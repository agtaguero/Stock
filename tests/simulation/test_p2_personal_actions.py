from dataclasses import replace
from decimal import ROUND_HALF_UP, Decimal, localcontext
from itertools import product
from typing import cast

import pytest

from services.simulation.p2_cohort import CHANNELS, WAITS, Channel
from services.simulation.p2_personal_actions import (
    ACTIONS,
    Choice,
    Entry,
    compare_actions,
    price_delta,
    read_actions,
)
from services.simulation.p2_read_times import trial
from tests.performance.p2_personal_actions import TARGET, data, reference

FILES = data()
ITEMS = read_actions(*FILES)


def parse_actions(raw: bytes):
    return read_actions(FILES[0], FILES[1], FILES[2], raw)


def update(n: int, *changes: tuple[int, str]) -> bytes:
    lines = FILES[-1].decode().splitlines()
    row = lines[n].split(",")
    for i, v in changes:
        row[i] = v
    lines[n] = ",".join(row)
    return ("\n".join(lines) + "\n").encode()


def demo(entries: tuple[Entry, ...] = ITEMS, mode: Channel = "both", wait: int = 1):
    return compare_actions(entries, 200_000, wait, mode)


def test_frozen_tables_and_independent_scopes():
    assert reference() == TARGET.read_text()
    r = demo()
    summary = r["summary"]["all"]
    assert list(summary["counts"].values()) == [4, 5, 2, 2, 3, 4]
    assert summary["times"] == [6, 30, 329]
    assert (summary["reported"], summary["paper"], summary["pairs"]) == (5, 6, 5)
    assert summary["fees"] == [8, 3151, 3] and summary["orders"] == 11 and summary["late"] == 5
    rows = r["rows"]
    assert [v["delta"] for v in rows if v["delta"] is not None] == [-130, 40, -93, 70, -48]
    assert [r["reason"] for r in rows] == [
        "paired",
        "same",
        "blank",
        "paired",
        "unconfirmed",
        "expired",
        "paired",
        "paired",
        "expired",
        "blank",
        "expired",
        "paired",
        "expired",
        "blank",
        "paired",
        "blank",
        "early",
        "unseen",
        "late",
        "after",
    ]
    assert rows[8]["ready"] == 2200 and rows[8]["state"] == "complete" and rows[8]["late"]
    assert rows[17]["state"] == "pending" and rows[17]["ready"] is None
    assert rows[7]["state"] == "skip" and r["replay"]["rows"][7]["seen"]["via"] == "both"
    assert rows[11]["delta"] == 70 and r["summary"]["sell"]["fees"][2] >= 1
    assert r["summary"]["buy"]["counts"]["partial"] == 1


def test_cannot_borrow_an_earlier_route_by_combining_channels():
    both = demo(wait=5)
    mail = demo(mode="email", wait=5)
    assert both["summary"]["all"]["times"] is None
    assert both["rows"][14]["reason"] == "other"
    assert both["rows"][14]["ready"] == 335
    assert both["replay"]["rows"][14]["seen"]["start"] == 310
    assert mail["summary"]["all"]["times"] == [1, 329, 329]
    assert mail["rows"][14]["reason"] == "paired"
    assert demo(mode="phone")["rows"][14]["reason"] == "channel"
    assert demo((ITEMS[1],))["rows"][0]["reason"] == "unissued"
    assert demo((ITEMS[1],))["summary"]["buy"]["fees"] == [0, None, 0]
    failed = Entry(ITEMS[2].viewed, Choice("email", 21, 50))
    assert demo((failed,))["rows"][0]["reason"] == "failed"


def test_only_personal_entries_can_change_and_no_price_is_imputed():
    empty = tuple(replace(e, choice=None) for e in ITEMS)
    for mode, w in product(CHANNELS, WAITS[1:]):
        original = trial(tuple(q.viewed for q in ITEMS), 200_000, w, cast(Channel, mode))
        for entries in (ITEMS, empty):
            r = demo(entries, cast(Channel, mode), w)
            assert r["replay"] == original
            sums = r["summary"]
            for bucket in ("counts", "reasons"):
                assert sum(sums["all"][bucket].values()) == len(ITEMS)
                for k, n in sums["all"][bucket].items():
                    assert n == sums["buy"][bucket][k] + sums["sell"][bucket][k]
            if entries is empty:
                assert sums["all"]["counts"]["blank"] == 20 and sums["all"]["fees"] == [0, None, 0]
                assert all(row["delta"] is None and row["lag"] is None for row in r["rows"])


def test_exact_second_boundaries_with_every_decision_around_activation_and_expiry():
    item = ITEMS[0].viewed
    for t in range(1502):
        r = demo((Entry(item, Choice("phone", t, t)),))
        expected = "early" if t < 70 else "same" if t == 70 else "paired" if t < 1500 else "after"
        assert r["rows"][0]["reason"] == expected
    for t in [1499, 1500, 1501, 48_600]:
        row = demo((Entry(item, Choice("phone", 71, t)),))["rows"][0]
        assert row["late"] == (t >= 1500)
        assert row["reason"] == ("late" if t >= 1500 else "paired")
        assert row["delta"] is None
    for state, choice in [
        ("pending", Choice("phone", 71, 72, 200)),
        ("unfilled", Choice("phone", 71, 72, 200, 0, 0, 0)),
        ("partial", Choice("phone", 71, 72, 200, 100, 204700)),
        ("complete", Choice("phone", 71, 72, 100, 100, 204700)),
    ]:
        record = demo((Entry(item, choice),))
        s = record["rows"][0]
        assert s["state"] == state and s["reason"] == "paired"
        assert s["delta"] == (0 if choice.filled else None)
        assert record["summary"]["all"]["fees"] == ([1, 0, 0] if choice.fee == 0 else [0, None, 1])


def test_price_comparison_rounds_only_once_even_for_large_products_and_half_steps():
    with localcontext() as context:
        context.prec = 40
        for n, k in product([1, 3, 7, 20, 999_999, 1_000_000], [1, 20, 59, 79, 500_000]):
            for off in (-1, 0, 1, 3, 29):
                a, b = 999_900 * n + off, 999_900 * k + 1
                want = (10 * (Decimal(a) / n - Decimal(b) / k)).quantize(
                    Decimal(1), rounding=ROUND_HALF_UP
                )
                assert price_delta(a, n, b, k) == int(want)
                assert price_delta(b, k, a, n) == -int(want)


@pytest.mark.parametrize(
    "changes",
    [
        [(0, "S029")],
        [(1, "P010")],
        [(2, "2")],
        [(3, "2027-01-05")],
        [(4, "sell")],
        [(5, "both")],
        [(6, "skip")],
        [(6, "")],
        [(7, "072")],
        [(7, "-1")],
        [(7, "9e1")],
        [(7, "761")],
        [(8, "48601")],
        [(9, "0")],
        [(9, "1000001")],
        [(9, "")],
        [(10, "501")],
        [(10, "")],
        [(10, "0")],
        [(11, "")],
        [(11, "00000")],
        [(11, "569999")],
        [(11, "660001")],
        [(11, "-1")],
        [(12, "1000000000")],
        [(10, ""), (11, "")],
        [(11, "610200,1")],
    ],
)
def test_rejects_partial_mixed_or_out_of_range_action_tables(changes):
    with pytest.raises(ValueError):
        parse_actions(update(1, *changes))


def test_ascii_bom_size_order_and_blank_rows_only_match_their_plan():
    a = FILES[-1]
    assert parse_actions(b"\xef\xbb\xbf" + a.replace(b"\n", b"\r\n")) == ITEMS
    assert parse_actions(a.rstrip(b"\n")) == ITEMS
    for raw in [
        a + b"\n",
        a + a,
        a[: a.rfind(b"S019")],
        ACTIONS.encode(),
        b"0" * 262145,
        a.replace(b"760", b"user@example.invalid"),
        a.replace(b"500", b"=4+1", 1),
        update(3, (12, "0")),
        update(5, (10, "0")),
        update(13, (12, "0")),
    ]:
        with pytest.raises(ValueError) as exc:
            parse_actions(raw)
        assert "example" not in str(exc.value) and "S019" not in str(exc.value)
    for amt in ("570000", "660000"):
        d = parse_actions(update(1, (11, amt), (12, "999999999")))
        assert d[0].choice and d[0].choice.amount == int(amt)
    assert "610200" not in repr(ITEMS[0]) and "610200" not in repr(ITEMS[0].choice)


def test_price_band_maximum_and_zero_fee_are_read_without_float_conversion():
    plans = FILES[0].replace(b"1900,2200", b"1900,1000000", 1)
    raw = update(1, (9, "1000000"), (10, "1000000"), (11, "1000000000000"), (12, "0"))
    items = read_actions(plans, FILES[1], FILES[2], raw)
    assert items[0].choice and items[0].choice.amount == 10**12 and items[0].choice.fee == 0
    with pytest.raises(ValueError):
        read_actions(plans, FILES[1], FILES[2], raw.replace(b"1000000000000", b"1000000000001"))
