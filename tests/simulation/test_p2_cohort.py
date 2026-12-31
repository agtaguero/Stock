"""Independent accounting, time, continuity and file checks for paired delay runs."""

import json
from dataclasses import replace
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from itertools import product
from typing import cast

import pytest

from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import (
    CHANNELS,
    OUTCOMES,
    WAITS,
    Activation,
    Channel,
    Receipt,
    activate,
    read_cohort,
    report,
)
from tests.performance.p2_cohort import DAYS, EXAMPLES, SUMMARY, encode, exercise, sessions

DETAILS = (EXAMPLES / "cohort-plans.csv").read_bytes()
TAPE = (EXAMPLES / "cohort-prints.csv").read_bytes()
SAMPLE = read_cohort(DETAILS, TAPE)


def test_summary_and_calendar_contract():
    assert encode(exercise()) + "\n" == SUMMARY.read_text()
    assert DAYS.read_text() == sessions()
    assert len(json.loads(SUMMARY.read_text())["runs"]) == 4 * (1 + 3 * 4)


def test_delivery_start_never_mix_two_clocks():
    # The phone was delivered first, but the server only learns that fact at +110.
    p = SAMPLE[6]
    assert activate(p, 1, "both") == Activation("ready", "email", 100)
    assert activate(p, 1, "phone") == Activation("ready", "phone", 110)
    assert activate(p, 5, "both") == Activation("ready", "phone", 310)
    assert activate(SAMPLE[7], 1, "both") == Activation("ready", "both", 70)
    assert activate(SAMPLE[5], 1, "both") == Activation("expired", "phone", 70)
    assert activate(SAMPLE[12], 1, "both") == Activation("unconfirmed")
    assert activate(replace(p, phone=Receipt(10, p.stop)), 1, "phone") == Activation("unconfirmed")
    assert activate(replace(p, email=Receipt(None, p.stop)), 1, "email") == Activation(
        "unconfirmed"
    )
    assert activate(SAMPLE[9], 1, "both") == Activation("unconfirmed")
    assert activate(SAMPLE[9], 1, "phone") == Activation("failed")
    assert activate(SAMPLE[9], 0, "phone") == Activation("ready", "team", 0)


def test_all_plans_stay_in_denominator_and_ineligible_is_not_an_order():
    r = report(SAMPLE, 200_000, 1, "both")
    assert r["counts"] == {
        "all": [2, 4, 1, 0, 0, 3, 5, 5, 0],
        "buy": [1, 2, 0, 0, 0, 1, 2, 4, 0],
        "sell": [1, 2, 1, 0, 0, 2, 3, 1, 0],
    }
    assert r["final"] == 20_298_205 and r["fees"] == 12_695
    a, b, c, _, e, f, g = r["rows"][:7]
    assert (a["ordered"], a["filled"], a["cancelled"], a["sellable"]) == (1400, 400, 1000, 0)
    assert (b["ordered"], b["filled"], b["cancelled"], b["sellable"]) == (400, 0, 400, 400)
    assert [m["status"] for m in [c, e, f]] == ["failed", "unconfirmed", "expired"]
    assert all(
        m[k] is None
        for m in (c, e, f)
        for k in ("filled", "notional", "fees", "ordered", "cancelled")
    )
    assert [s[0] for s in a["steps"]] == [
        "not_after_activation",
        "not_after_activation",
        "not_after_activation",
        "halted",
        "outside_limit",
        "filled",
        "no_lot",
        "insufficient_evidence",
        "stale",
        "expired",
    ]
    assert [s[1] for s in g["steps"]][:4] == [0, 0, 0, 400]
    assert report(SAMPLE, 200_000, 0, "both")["final"] - r["final"] == 260_142
    assert report(SAMPLE, 200_000, 1, "email")["counts"]["all"] == [3, 5, 1, 1, 0, 3, 3, 4, 0]


def test_team_must_have_placed_the_order():
    # In this truncation there is no original buy. A stray email time cannot create a sale.
    p = (SAMPLE[1],)
    assert report(p, 200_000, 0, "email")["rows"][0]["status"] == "no_position"
    assert report(p, 200_000, 1, "email")["rows"][0]["status"] == "no_source_order"
    pricy = replace(SAMPLE[0], limit=1_000_000, band=(100, 1_000_000))
    assert report((pricy,), 100_000, 0, "both")["rows"][0]["status"] == "no_cash"
    assert report((pricy,), 100_000, 1, "both")["rows"][0]["status"] == "no_source_order"


def test_marks_can_be_missing_but_never_drive_decisions():
    original = report(SAMPLE, 300_000, 5, "phone")
    changed = report(tuple(replace(p, close=None) for p in SAMPLE), 300_000, 5, "phone")
    assert changed["final"] is None
    for a, b in zip(original["rows"], changed["rows"], strict=True):
        assert b == dict(a, value=None if a["held"] else a["cash"])
    # A weekend, no order on Monday, then a later session. No forward fill.
    separated = (SAMPLE[0], SAMPLE[3])
    assert report(separated, 200_000, 1, "both")["rows"][-1]["ordered"] == 400


def charge(notional: int, sell: bool) -> int:
    def rounded(rate: str) -> int:
        return int((notional * Decimal(rate)).quantize(Decimal(1), rounding=ROUND_HALF_UP))

    if not notional:
        return 0
    return max(500, rounded("0.00030")) + rounded("0.00001") + (rounded("0.00050") if sell else 0)


@pytest.mark.parametrize(("capital", "mode", "wait"), tuple(product(CAPITALS, CHANNELS, WAITS)))
def test_walk_all_money_and_holdings_independently(capital, mode, wait):
    r = report(SAMPLE, capital, wait, cast(Channel, mode))
    cash = capital * 100
    held = total_fees = 0
    assert set(r["counts"]) == {"all", "buy", "sell"}
    for p, row in zip(SAMPLE, r["rows"], strict=True):
        sell = p.side == "sell"
        qty = notional = fees = 0
        if row["ordered"] is not None:
            if sell:
                assert row["ordered"] == held
            else:
                budget = min(capital * 15, cash)
                max_cost = row["ordered"] * p.limit
                extra = max_cost + p.limit * 100
                assert max_cost + charge(max_cost, False) <= budget < extra + charge(extra, False)
            for tick, step in zip(p.tape, row["steps"], strict=True):
                reason, filled, price, cost = step
                if filled:
                    assert (
                        reason == "filled" and tick.evidence == "print" and tick.status == "trading"
                    )
                    assert price == tick.price_fen + (-1 if sell else 1)
                    assert filled % 100 == 0 and 10 * filled <= tick.volume
                    qty += filled
                    notional += filled * price
                    fees += cost
                    assert fees == charge(notional, sell)
                else:
                    assert price is None and cost == 0
            assert (row["filled"], row["notional"], row["fees"]) == (qty, notional, fees)
            assert row["ordered"] == qty + row["cancelled"]
        else:
            assert row["filled"] is None and not row["steps"]
        cash += (notional if sell else -notional) - fees
        total_fees += fees
        prev = held
        held += -qty if sell else qty
        assert row["cash"] == cash >= 0 and row["held"] == held >= 0
        assert row["sellable"] == (held if sell else prev)
        assert p.close is not None
        assert row["value"] == cash + held * p.close
    assert total_fees == r["fees"] and r["final"] == r["rows"][-1]["value"]
    for scope, counts in r["counts"].items():
        assert len(counts) == len(OUTCOMES)
        assert sum(counts) == (20 if scope == "all" else 10)
        for k, count in zip(OUTCOMES, counts, strict=True):
            assert count == sum(
                row["status"] == k and (scope == "all" or p.side == scope)
                for p, row in zip(SAMPLE, r["rows"], strict=True)
            )


def test_strict_files_and_windows_newlines():
    assert read_cohort(b"\xef\xbb\xbf" + DETAILS.replace(b"\n", b"\r\n"), TAPE.rstrip()) == SAMPLE
    empty = TAPE.splitlines(keepends=True)[0]
    single = DETAILS.splitlines(keepends=True)
    assert read_cohort(single[0] + single[18], empty) == (SAMPLE[17],)
    for plans, tape in [
        (b"", TAPE),
        (DETAILS, empty),
        (DETAILS, TAPE + b"\n"),
        (DETAILS, b"x" * 262145),
        (DETAILS, TAPE + TAPE.splitlines(keepends=True)[1]),
        (b"\xff" + DETAILS, TAPE),
    ]:
        with pytest.raises(ValueError):
            read_cohort(plans, tape)


@pytest.mark.parametrize(
    ("target", "before", "after"),
    [
        (0, "S019", "=000"),
        (0, "2027-01-04", "2027-01-01"),
        (0, "2027-01-04", "20270104"),
        (0, "2027-01-04", "2027-01-05"),
        (0, "P002", "P001"),
        (0, "buy", "BUY"),
        (0, "1900", "2060"),
        (0, "2053", "2201"),
        (0, "1500", "7201"),
        (0, "1500", "0"),
        (0, "expiry", "invalid"),
        (0, "10,10,40", "12,10,40"),
        (0, "10,10,40", "unknown,10,40"),
        (0, "10,10,40", "failed,,40"),
        (0, "10,10,40", "00,10,40"),
        (0, "10,10,40", "-1,10,40"),
        (0, "S019,P001,1", "S019,P001,2"),
        (1, "S019", "S021"),
        (1, "P001", "P002"),
        (1, "2027-01-04", "2027-01-05"),
        (1, "trading", "ok"),
        (1, "print", "trade"),
        (1, ",1,1,1,", ",1,2,1,"),
        (1, ",1,1,1,", ",2,1,1,"),
        (1, ",1,1,1,", ",1,1,75,"),
        (1, "3000", "100000001"),
        (1, "2039", "0"),
        (1, "2039", "20.39"),
        (1, "2039", "+2039"),
        (1, "2039", "NaN"),
        (1, "2039", "<alert>"),
        (1, "2039", "2 039"),
    ],
)
def test_refuse_bad_records_atomically(target, before, after):
    files = [DETAILS, TAPE]
    assert before.encode() in files[target]
    files[target] = files[target].replace(before.encode(), after.encode(), 1)
    with pytest.raises(ValueError) as exc:
        read_cohort(*files)
    assert "P001" not in str(exc.value)


def test_no_silent_coercion():
    with pytest.raises(ValueError):
        report(SAMPLE, 200000, True, "both")
    with pytest.raises(ValueError):
        report(SAMPLE, 200000, 2, "both")
    with pytest.raises(ValueError):
        report(SAMPLE, 99999, 1, "both")
    with pytest.raises(ValueError):
        report((SAMPLE[1], replace(SAMPLE[0], day=date(2027, 1, 5))), 100000, 1, "email")
