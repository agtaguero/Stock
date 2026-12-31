"""The execution exercises use invented prints, never delayed market quotes."""

from dataclasses import replace
from datetime import date, datetime, timedelta

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from services.simulation.p2_audit import review
from services.simulation.p2_cases import (
    BUY_DAY,
    CAPITALS,
    RECEIPTS,
    SELL_DAY,
    cases,
    clock,
    observation,
    reference,
    scenario,
)
from services.simulation.p2_execution import Position, fees, lots_for, simulate

ACCOUNT = Position(BUY_DAY, 20_000_000)
BUY = scenario(BUY_DAY, "buy", 1400)
START = observation(BUY_DAY, 1, 1, 2039, 3000)
NEXT = observation(BUY_DAY, 2, 75, 2046, 4000)


def test_original_cash_reconciliation_keeps_a_repeated_sale_out_of_all_balances():
    assert reference() == {
        "cashAfterBuyFen": 8999490,
        "buyFeeFen": 510,
        "firstNavFen": 10019490,
        "sameDaySell": "insufficient_sellable",
        "nextSellable": 1000,
        "cashAfterSaleFen": 9418776,
        "sellFeeFen": 714,
        "finalShares": 600,
        "finalNavFen": 10042776,
        "duplicates": 1,
    }
    assert SELL_DAY == date(2027, 1, 4)


@pytest.mark.parametrize("capital", CAPITALS)
@pytest.mark.parametrize("delivery", tuple(RECEIPTS))
def test_d_verifies_every_cash_movement_and_exclusion(capital, delivery):
    rows = cases(capital, delivery)
    review(capital, delivery, rows)
    zero, minute, five, fifteen, thirty = rows
    assert zero["target"] == {100000: 700, 200000: 1400, 300000: 2100, 1000000: 7300}[capital]
    assert zero["buy"]["filled"] == 700 and zero["buy"]["sellable"] == 0
    assert zero["sell"]["filled"] == 400 and zero["sell"]["sellable"] == 300
    assert zero["sell"]["navFen"] is None
    if delivery == "unknown":
        assert all(row["buyStatus"] == "unconfirmed" and row["buy"] is None for row in rows[1:])
        return
    if delivery == "both":
        assert minute["buy"]["filled"] == 400 and minute["sell"]["filled"] == 200
    else:
        assert minute["buy"]["filled"] == 0 and minute["sell"] is None
    assert five["buyStatus"] == fifteen["buyStatus"] == "unfilled"
    assert thirty["buyStatus"] == "expired" and thirty["buy"] is None


@pytest.mark.parametrize("bad", [None, 514.0, True, 515])
def test_d_rejects_replaced_fields_even_when_numerically_equal(bad):
    rows = cases(200000, "both")
    rows[0]["buy"]["feesFen"] = bad
    with pytest.raises(ValueError):
        review(200000, "both", rows)
    rows = cases(200000, "both")
    rows[0]["buy"]["steps"][0]["sequence"] = False
    with pytest.raises(ValueError):
        review(200000, "both", rows)


def test_holds_fee_once_even_if_print_is_repeated_and_releases_unfilled_cash():
    report = simulate(ACCOUNT, BUY, (START, NEXT, START, NEXT))
    assert (report.filled, report.cancelled) == (700, 700)
    assert report.notional_fen == 1430800 and report.fees_fen == 514
    reserve, a, b, first, second, end = report.steps
    assert reserve.frozen_fen == 2_870_000 + 890
    assert a.fee_fen == 506 and b.fee_fen == 8 and first.fee_fen == second.fee_fen == 0
    assert first.reason == second.reason == "duplicate"
    assert b.cash_fen == first.cash_fen == end.cash_fen == 18_568_686
    assert b.frozen_fen == 700 * 2050 + fees("buy", 1430800 + 700 * 2050) - 514
    assert end.remaining == end.frozen_fen == 0
    assert end.free_fen == end.cash_fen
    assert report.end.sellable == 0
    assert report.end.roll(SELL_DAY).sellable == 700
    assert report == simulate(ACCOUNT, BUY, (START, NEXT, START, NEXT))


def test_sell_freezes_only_sellable_lots_and_releases_remaining_after_stop():
    account = Position(BUY_DAY, 1_000_000, 800, 100)
    plan = scenario(BUY_DAY, "sell", 700)
    report = simulate(account, plan, (replace(START, price_fen=2041),))
    start, trade, stop = report.steps
    assert start.frozen_shares == 700 and start.sellable == 0
    assert trade.frozen_shares == 400 and trade.sellable == 0
    assert stop.frozen_shares == 0 and stop.sellable == 400
    assert report.end.bought_today == 100 and report.end.shares == 500
    assert trade.price_fen == 2040 and trade.filled == 300
    assert simulate(account, replace(plan, shares=800), ()).reason == "insufficient_sellable"
    assert simulate(account, plan, (replace(START, price_fen=2040),)).filled == 0


@pytest.mark.parametrize(
    ("obs", "reason"),
    [
        (observation(BUY_DAY, 1, 0, 2000, 1000, delay=2), "not_after_activation"),
        (observation(BUY_DAY, 1, -1, 2000, 1000, delay=2), "not_after_activation"),
        (observation(BUY_DAY, 1, 1499, 2000, 1000, delay=1), "expired"),
        (observation(BUY_DAY, 1, 1, 2000, 1000, delay=6), "stale"),
        (replace(START, status="halted"), "halted"),
        (replace(START, status="unknown"), "unknown"),
        (replace(START, status="locked_up"), "locked_up"),
        (replace(START, price_fen=2050), "outside_limit"),
        (replace(START, price_fen=1899), "outside_band"),
        (replace(START, volume=999), "no_lot"),
        (replace(START, evidence="snapshot"), "insufficient_evidence"),
        (replace(START, evidence="daily"), "insufficient_evidence"),
    ],
)
def test_no_fill_or_fee_for_disqualified_evidence(obs, reason):
    report = simulate(ACCOUNT, BUY, (obs,))
    assert any(step.reason == reason for step in report.steps)
    assert report.end == ACCOUNT and report.cancelled == 1400
    assert report.fees_fen == report.filled == 0
    assert report.steps[-1].frozen_fen == 0
    assert report.steps[-1].free_fen == ACCOUNT.cash_fen


def test_time_boundaries_end_lunch_and_next_session():
    assert simulate(ACCOUNT, BUY, (observation(BUY_DAY, 1, 1, 2000, 1000, delay=5),)).filled == 100
    plan = replace(BUY, stop=clock(BUY_DAY, 15000))
    lunch = observation(BUY_DAY, 1, 7200, 2000, 3000)
    assert simulate(ACCOUNT, plan, (lunch,)).steps[1].reason == "outside_session"
    for day in (BUY_DAY, date(2027, 1, 1), date(2027, 1, 5)):
        with pytest.raises(ValueError):
            ACCOUNT.roll(day)
    with pytest.raises(ValueError):
        simulate(ACCOUNT.roll(SELL_DAY), BUY, ())
    with pytest.raises(ValueError):
        replace(BUY, effective=datetime(2026, 12, 31, 9, 30))


def test_conflicting_duplicate_and_noncausal_inputs_stop_review():
    with pytest.raises(ValueError):
        simulate(ACCOUNT, BUY, (START, replace(START, price_fen=2041)))
    with pytest.raises(ValueError):
        simulate(ACCOUNT, BUY, (NEXT, START))
    with pytest.raises(ValueError):
        replace(START, matched=START.checked - timedelta(microseconds=1))
    with pytest.raises(ValueError):
        replace(BUY, approved=BUY.effective + timedelta(microseconds=1))
    assert simulate(ACCOUNT, replace(BUY, risk_passed=False), (START,)).reason == "risk_denied"
    assert simulate(Position(BUY_DAY, 1400 * 2050), BUY, (START,)).reason == "insufficient_cash"


@pytest.mark.parametrize(
    "values",
    [
        {"shares": True},
        {"shares": 1.0},
        {"shares": 170},
        {"shares": 0},
        {"slip_fen": -1},
        {"band": (2051, 2059)},
        {"risk_passed": 1},
        {"symbol": "600667.SH"},
    ],
)
def test_invalid_plans(values):
    with pytest.raises(ValueError):
        replace(BUY, **values)


@given(st.integers(0, 100_000_000), st.integers(1, 300000))
def test_target_lot_is_always_the_largest_affordable_quantity(cash, limit):
    qty = lots_for(cash, limit)
    assert qty % 100 == 0
    assert qty * limit + fees("buy", qty * limit) <= cash
    assert (qty + 100) * limit + fees("buy", (qty + 100) * limit) > cash


@given(st.lists(st.tuples(st.integers(0, 30000), st.integers(1850, 2250)), max_size=30))
@settings(max_examples=120, deadline=None)
def test_no_double_spend_with_interleaved_partial_fills(tape):
    items = tuple(
        observation(BUY_DAY, i, i, price, volume) for i, (volume, price) in enumerate(tape, 1)
    )
    result = simulate(ACCOUNT, BUY, items + items)
    assert result.cancelled + result.filled == BUY.shares
    assert result.end.cash_fen == ACCOUNT.cash_fen - result.notional_fen - result.fees_fen
    assert result.end.shares == result.end.bought_today == result.filled
    assert result.fees_fen == fees("buy", result.notional_fen)
    assert result.fees_fen == sum(s.fee_fen for s in result.steps)
    assert all(
        s.free_fen >= 0 and s.frozen_fen >= 0 and s.free_fen + s.frozen_fen == s.cash_fen
        for s in result.steps
    )
    assert all(
        s.filled and s.price_fen <= BUY.limit_fen for s in result.steps if s.price_fen is not None
    )
    assert result.steps[-1].frozen_fen == 0
