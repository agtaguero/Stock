import json
from copy import deepcopy
from dataclasses import replace
from itertools import product
from random import Random

import pytest

from services.evaluation.p2_delay_amounts import pair, series
from services.evaluation.p2_delay_audit import verify
from services.simulation.p2_cases import clock
from services.simulation.p2_cohort import Plan, Receipt
from tests.performance.p2_channel_paths import inputs
from tests.performance.p2_delay_amounts import TARGET, reference

PLANS = inputs()


def checked(plans: tuple[Plan, ...] = PLANS, capital: int = 200_000):
    histories, cases = series(plans, capital, "both")
    verify(plans, capital, "both", histories, cases)
    return histories, cases


BOOKS, CASES = checked()


def test_every_registered_pair_and_larger_portfolio_stays_separate():
    assert TARGET.read_text() == reference()
    ref = json.loads(TARGET.read_text())["runs"]
    assert (
        len(ref) == 120
        and len({(r["capital"], r["mode"], r["early"], r["late"]) for r in ref}) == 120
    )
    main = [r for r in ref if r["capital"] != 1_000_000 and r["early"] > 0]
    assert len(main) == 54
    assert sum(r["summary"]["edge"] > 0 for r in main) == 12
    assert sum(r["summary"]["edge"] < 0 for r in main) == 42
    assert all(
        r["summary"]["edge"] < 0 for r in ref if r["early"] == 0 or r["capital"] == 1_000_000
    )
    assert all(not r["summary"]["missing"] for r in ref)


def test_every_fen_and_different_exposures_are_explained_without_netting_history():
    main = CASES[0, 1]
    assert main["summary"] == dict(
        parts=dict(carry=-75800, price=-23500, extra=-176200, fees=15358),
        missing=0,
        best="P012",
        worst="P010",
        cash=-2965442,
        shares=1300,
        stock=2705300,
        edge=-260142,
    )
    a = main["rows"]
    assert a[0] == dict(
        id="P001",
        opening=0,
        common=400,
        difference=-800,
        carry=0,
        price=-3800,
        extra=-17400,
        fees=248,
        change=-20952,
        edge=-20952,
    )
    assert a[9]["change"] == -76423 and a[11]["change"] == 66533
    assert a[17]["change"] == a[17]["carry"] == 27300 and a[17]["common"] == 0
    assert [r["edge"] for r in a] == [sum(day["change"] for day in a[: n + 1]) for n in range(20)]
    for (front, back), c in CASES.items():
        reverse = pair(PLANS, BOOKS[back], BOOKS[front])
        for row, swapped in zip(c["rows"], reverse["rows"], strict=True):
            assert row["common"] == swapped["common"]
            for field in (
                "carry",
                "price",
                "extra",
                "fees",
                "edge",
                "change",
                "opening",
                "difference",
            ):
                assert row[field] == -swapped[field]


def test_later_can_finish_higher_but_is_not_a_new_observation():
    _, cases = checked(capital=100_000)
    s = cases[5, 15]["summary"]
    assert s["edge"] == 8244
    assert s["parts"] == dict(carry=-5300, price=17200, extra=-4600, fees=944)
    assert s["cash"] == -616056 and s["shares"] == 300 and s["stock"] == 624300
    assert CASES[5, 15]["summary"]["edge"] == -3851


def test_missing_price_never_borrows_another_mark_or_hides_the_terminal_if_known():
    p = PLANS[0]
    no_first = (replace(p, close=None), *PLANS[1:])
    _, values = checked(no_first)
    data = values[0, 1]
    a, b, c = data["rows"][:3]
    assert a["edge"] is None and a["change"] is None and a["extra"] is None and a["price"] == -3800
    assert b["edge"] == -15631 and b["change"] is None and b["carry"] is None
    assert c["change"] == -24322
    assert data["summary"] == dict(
        parts=dict(carry=None, extra=None, fees=15358, price=-23500),
        missing=2,
        best=None,
        worst=None,
        cash=-2965442,
        shares=1300,
        stock=2705300,
        edge=-260142,
    )
    _, unknown = checked(tuple(replace(item, close=None) for item in PLANS))
    assert unknown[0, 1]["summary"]["edge"] is None and unknown[0, 1]["summary"]["stock"] is None
    _, flat = checked((replace(p, close=None, tape=()),))
    assert flat[0, 1]["summary"] == dict(
        parts=dict(carry=0, extra=0, fees=0, price=0),
        missing=0,
        best=None,
        worst=None,
        cash=0,
        shares=0,
        stock=0,
        edge=0,
    )


def test_pairing_splits_one_execution_by_original_share_order_exactly():
    p = PLANS[0]
    for first, last in product([100, 200, 300, 400], [100, 200, 300, 600]):
        tape = (
            replace(p.tape[0], volume=first * 10),
            replace(p.tape[5], sequence=2, volume=last * 10),
        )
        _, values = checked((replace(p, tape=tape),))
        row = values[0, 1]["rows"][0]
        assert row["common"] == last
        assert row["price"] == min(first, last) * (2040 - 2047)
        assert row["extra"] == -(
            (first - min(last, first)) * (2053 - 2040) + min(first, last) * (2053 - 2047)
        )


def test_mutating_single_fill_amount_clock_status_fee_or_balance_is_detected():
    for key in BOOKS[0]["rows"][0]:
        if key == "steps":
            continue
        b = deepcopy(BOOKS)
        row = b[0]["rows"][0]
        row[key] = row[key] + 1 if type(row[key]) is int else "other"
        with pytest.raises(ValueError):
            verify(PLANS, 200000, "both", b, CASES)
    for i in range(4):
        books = deepcopy(BOOKS)
        books[0]["rows"][0]["steps"][0][i] = 1
        with pytest.raises(ValueError):
            verify(PLANS, 200000, "both", books, CASES)
    for field in CASES[0, 1]["rows"][0]:
        changed = deepcopy(CASES)
        changed[0, 1]["rows"][0][field] = False
        with pytest.raises(ValueError):
            verify(PLANS, 200000, "both", BOOKS, changed)
    for key in ("fees", "final"):
        b = deepcopy(BOOKS)
        b[5][key] += 1
        with pytest.raises(ValueError):
            verify(PLANS, 200000, "both", b, CASES)
    with pytest.raises(ValueError):
        verify(PLANS[::-1], 200000, "both", BOOKS, CASES)
    with pytest.raises(ValueError):
        verify(PLANS, 200000, "phone", BOOKS, CASES)
    with pytest.raises(ValueError):
        verify(PLANS, 200000, "both", BOOKS, {})
    with pytest.raises(ValueError):
        verify(
            (replace(PLANS[0], tape=PLANS[0].tape[::-1]), *PLANS[1:]), 200000, "both", BOOKS, CASES
        )
    b = deepcopy(BOOKS)
    b[1]["rows"][0]["steps"].reverse()
    with pytest.raises(ValueError):
        verify(PLANS, 200000, "both", b, CASES)


def test_independent_replay_with_mutated_inputs_and_equal_timestamps():
    # Reuse source dates and identities. No random paths outside this test.
    rng = Random(1703)
    receipts = (Receipt(None, None), Receipt(None, 5), Receipt(0, 90), Receipt(40, 40))
    for n in range(24):
        items = []
        for p in PLANS:
            ticks = []
            for k in range(rng.randrange(1, 10)):
                t = clock(p.day, 75 + 300 * k)
                lag = rng.choice([0, 1, 5, 6])
                r = replace(
                    PLANS[0].tape[0],
                    sequence=k + 1,
                    event=t,
                    published=t,
                    received=t,
                    checked=t,
                    matched=clock(p.day, 75 + 300 * k + lag),
                    status=rng.choice(["halted", "trading", "locked_down", "trading"]),
                    evidence=rng.choice(["daily", "snapshot", "print", "print"]),
                    price_fen=rng.choice([1800, 2032, 2045, 2050, 2200, 2205]),
                    volume=rng.choice([999, 1000, 2100, 7100, 99999999]),
                )
                ticks.append(r)
            items.append(
                replace(
                    p,
                    tape=tuple(ticks),
                    phone=rng.choice(receipts),
                    email=rng.choice(receipts),
                    close=rng.choice([None, 2050, 2052, 2081]),
                    stop=rng.choice([75, 400, 905, 2710]),
                )
            )
        checked(tuple(items), [100_000, 200_000, 300_000, 1_000_000][n % 4])
