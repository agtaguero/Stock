"""Isolated synthetic recipients. No intervention may remove an unfilled plan."""

import json
from dataclasses import replace

import pytest

from services.simulation.p2_cap import Policy, before, over, trial
from services.simulation.p2_cohort import Activation, _advance
from services.simulation.p2_execution import MAXIMUM, Position, fees
from tests.performance.p2_cap import REPORT, audit, exercise, signals
from tests.performance.p2_quarter import DAYS, price


def test_all_groups_agree_with_saved_results_and_unchanged_q_lag():
    data = exercise()
    assert json.loads(REPORT.read_bytes()) == data
    assert len(data["trials"]) == 156
    assert len({(r["schedule"], r["capital"], r["mode"], r["wait"]) for r in data["trials"]}) == 156
    assert [sum(item["counts"][p]["unsafe"] for item in data["totals"]) for p in Policy] == [
        99,
        2,
        31,
        0,
    ]
    for item in data["totals"]:
        for p in Policy:
            stats = item["counts"][p]
            assert stats["paths"] == 52
            assert stats["plans"] == len(signals(item["schedule"])) * 52
            assert stats["plans"] >= stats["filled"] + stats["blocked"] + stats["unfilled"]
            if p is not Policy.KEEP:
                assert stats["excess"] == stats["trimmed"] + stats["blocked"]


def test_equal_allowed_one_fen_less_can_block_even_before_the_display_moves():
    # 2100 shares worth 44100 yuan. After paying for the new 700 shares
    # and cumulative fee, cash must be 13/7 as large for exact equality.
    gross = 700 * 2100
    c = 4410000 * 13 // 7 + gross + fees("buy", gross)
    ok = Position(DAYS[0], c, 1400)
    a = before(100000, ok, 2100, 2500, Policy.BLOCK)
    assert a.allowed == a.requested == 700 and not a.excess
    assert a.final_holding * 100 == (a.final_holding + a.final_cash) * 35
    short = replace(ok, cash_fen=c - 1)
    for policy, expected in ((Policy.KEEP, 700), (Policy.BLOCK, 0), (Policy.TRIM, 600)):
        b = before(100000, short, 2100, 2500, policy)
        assert b.excess and b.requested == 700 and b.allowed == expected
    assert before(100000, ok, 2100, 2500, Policy.UPPER).allowed < 700


@pytest.mark.parametrize("cap", [100000, 200000, 300000, 1000000])
@pytest.mark.parametrize(
    "cash,held",
    [(0, 0), (500, 0), (123400, 200), (9700000, 1100), (14500000, 3000), (17421733, 4900)],
)
def test_largest_valid_cent_based_lot_found_even_for_partial_fills(cap, cash, held):
    for limit in [1746, 2000, 2031, 2499]:
        wallet = Position(DAYS[0], cash, held)
        for policy in (Policy.TRIM, Policy.UPPER):
            entry = before(cap, wallet, limit, 2500, policy)
            assert entry.allowed % 100 == 0 and entry.allowed <= entry.requested
            expected = 0
            for n in range(100, entry.requested + 1, 100):
                residual = cash - n * limit - fees("buy", n * limit)
                assert residual >= 0
                value = (held + n) * entry.mark
                if value * 65 <= residual * 35:
                    expected = n
                    assert n <= entry.allowed
                else:
                    assert n > entry.allowed
            assert entry.allowed == expected
            # Every lesser fill, at a better price, is also within the checked bound.
            for n in range(100, entry.allowed + 1, 100):
                cost = n * (limit - 17)
                assert not over(cash - cost - fees("buy", cost), (held + n) * entry.mark)


@pytest.mark.parametrize("policy", list(Policy))
def test_only_the_recipients_book_changes_and_no_future_prices_used(policy):
    plans = signals("B")
    rows, checks = trial(plans, 200000, 30, "both", policy)
    assert len(rows) == 31
    first = next(c for c in checks if c[0] == "P009")
    assert first[1:4] == [14368355, 2800, 1996]
    assert first[5:7] == [
        1500,
        {Policy.KEEP: 1500, Policy.BLOCK: 0, Policy.TRIM: 600, Policy.UPPER: 200}[policy],
    ]
    index = next(i for i, p in enumerate(plans) if p.key == "P009")
    changed = plans[:index] + (replace(plans[index], close=2500, tape=()),)
    new, new_checks = trial(changed, 200000, 30, "both", policy)
    assert new_checks[-1] == first
    assert new[-1]["ordered"] == rows[index]["ordered"]
    assert rows[:index] == new[:index]
    assert new[-1]["filled"] in (0, None)
    blocked = [r for r in rows if r["status"] == "blocked"]
    assert all(
        all(r[k] is None for k in ["ordered", "cancelled", "filled", "notional", "fees"])
        and r["steps"] == []
        for r in blocked
    )
    for plan, row in zip(plans, rows, strict=True):
        if row["ordered"]:
            assert row["filled"] + row["cancelled"] == row["ordered"]
            if plan.side == "buy":
                assert row["sellable"] == row["held"] - row["filled"]
        if plan.side == "sell":
            assert row["status"] != "blocked"


def test_total_rejection_does_not_force_an_exit_or_guarantee_the_close():
    plans = signals("buys")
    result = audit(plans, 200000, "both", 30, Policy.BLOCK)
    assert result["daysOver"] == 1
    assert result["summary"]["breach"] == "2026-12-10"
    assert result["summary"]["exposure"] == 3500
    rows, _ = trial(plans, 200000, 30, "both", Policy.BLOCK)
    last = next(row for row in rows if row["id"] == "P045")
    assert last["status"] == "expired"
    assert not any(p.day == DAYS[45] for p in plans)
    assert not over(last["cash"], last["held"] * price(44))
    assert over(last["cash"], last["held"] * price(45))


def test_no_source_no_activation_no_buy_check():
    plans = signals("sells")
    rows, checks = trial(plans, 100000, 1, "both", Policy.TRIM)
    assert rows[0]["status"] == "no_source_order"
    assert rows[0]["start"] is None
    assert any(r["status"] == "unconfirmed" for r in rows)
    inactive = {
        r["id"]
        for r in rows
        if r["status"] in ("unconfirmed", "failed", "expired", "no_source_order")
    }
    assert inactive.isdisjoint(c[0] for c in checks)


@pytest.mark.parametrize(
    "claims",
    [
        (True, 2000, 2500, Policy.KEEP),
        (100000, True, 2500, Policy.UPPER),
        (100000, 2000, 1900, Policy.TRIM),
        (100000, 2000, 2500, "block"),
        (100000, 0, 2500, Policy.BLOCK),
        (100000, 1000, MAXIMUM, Policy.UPPER),
    ],
)
def test_malformed_inputs_do_not_fall_back_to_permitting_an_order(claims):
    cap, limit, upper, policy = claims
    with pytest.raises(ValueError):
        before(cap, Position(DAYS[0], 10000000, 100), limit, upper, policy)


@pytest.mark.parametrize("ceiling", [False, -100, 1, 99, 100.0])
def test_order_engine_rejects_bad_ceiling_or_a_sell(ceiling):
    wallet = Position(DAYS[0], 10000000, 100)
    start = Activation("ready", "team", 0)
    plans = signals("B")
    with pytest.raises(ValueError):
        _advance(wallet, plans[0], 100000, start, buy_ceiling=ceiling)
    with pytest.raises(ValueError):
        _advance(wallet, plans[1], 100000, start, buy_ceiling=0)
    with pytest.raises(ValueError):
        trial((plans[0], plans[0]), 100000, 0, "both", Policy.TRIM)
