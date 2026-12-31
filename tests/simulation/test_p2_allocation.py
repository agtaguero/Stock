from dataclasses import replace
from fractions import Fraction
from random import Random

import pytest

from services.simulation.p2_allocation import (
    Budget,
    Limits,
    Target,
    Unsettled,
    combine,
    remaining_capacity,
)

BASE = Budget((4000, 3000, 2000), 1000)
A = Target((1000, 800, 0, 1500, 0), 6700)
B = Target((500, 0, 1200, 1000, 0), 7300)
C = Target((0, 1000, 1500, 2000, 0), 5500)
OLD = Budget((3000, 3000, 3000), 1000)


def test_complete_worked_example_and_independent_cash_equation():
    result = combine(BASE, (A, B, C), Limits())
    assert result.raw.stocks == (550, 520, 660, 1300, 0)
    assert result.raw.cash == 1000 + 2680 + 2190 + 1100 == 6970
    assert result.by_name.stocks == (550, 520, 660, 1000, 0)
    assert result.by_name == result.by_industry == result.limited
    assert 1_000_000 * result.limited.cash / 10_000 == 727000


def test_one_symbol_then_industry_then_total_caps_leave_every_residual_in_cash():
    all_in = Target((2000, 2000, 2000, 2000, 2000), 0)
    result = combine(
        Budget((4000, 3000, 3000), 0),
        (all_in,) * 3,
        Limits(stock=1500, industry=3500, invested=6000),
    )
    assert result.raw.stocks == (2000,) * 5 and result.raw.cash == 0
    assert result.by_name.stocks == (1500,) * 5 and result.by_name.cash == 2500
    part = Fraction(3500, 3)
    assert result.by_industry.stocks == (part, part, 1500, 1500, part)
    assert result.by_industry.cash == 3500
    assert result.limited.stocks == (
        part * 12 / 13,
        part * 12 / 13,
        Fraction(18000, 13),
        Fraction(18000, 13),
        part * 12 / 13,
    )
    assert result.limited.cash == 4000
    assert combine(BASE, (A, B, C), Limits(invested=0)).limited.cash == 10000


def test_caps_conserve_every_fraction_for_asymmetric_fixed_seed_examples():
    rng = Random(7)
    for _ in range(90):

        def target():
            weights = tuple(rng.randrange(2001) for _ in range(5))
            return Target(weights, 10000 - sum(weights))

        plans = tuple(target() for _ in range(3))
        stock, industry, total = rng.randrange(1501), rng.randrange(3501), rng.randrange(9501)
        limits = Limits(stock=stock, industry=industry, invested=total)
        result = combine(Budget((3227, 1821, 4079), 873), plans, limits)
        for i in range(5):
            exact = (
                3227 * plans[0].stocks[i] + 1821 * plans[1].stocks[i] + 4079 * plans[2].stocks[i]
            )
            assert result.raw.stocks[i] == Fraction(exact, 10000)
            assert (
                0
                <= result.limited.stocks[i]
                <= result.by_industry.stocks[i]
                <= result.by_name.stocks[i]
                <= result.raw.stocks[i]
            )
        values = result.limited.stocks
        assert max(values) <= stock
        assert max(values[0] + values[1] + values[4], values[2] + values[3]) <= industry
        assert sum(values) <= total
        assert sum(values) + result.limited.cash == 10000


def test_no_redistribution_of_idle_budget_or_missing_industry():
    cash = Target((0,) * 5, 10000)
    assert combine(BASE, (cash, B, C), Limits()).raw.cash == 5000 + 2190 + 1100 == 8290
    with pytest.raises(PermissionError, match="缺少正权重"):
        combine(BASE, (None, B, C), Limits())
    assert (
        combine(Budget((0, 3000, 2000), 5000), (None, B, C), Limits()).raw.cash
        == 5000 + 2190 + 1100
        == 8290
    )
    assert combine(Budget((0, 0, 0), 10000), (None,) * 3, Limits()).limited.cash == 10000
    with pytest.raises(PermissionError, match="行业"):
        combine(BASE, (A, B, C), Limits(industries=(None, 1, 2, 2, 3)))
    assert combine(BASE, (A, B, C), Limits(industries=(1, 1, 2, 2, None))).limited.cash == 7270


def test_double_counting_conflicts_and_limit_cash_are_not_buying_power():
    result = combine(BASE, (A, B, C), Limits())
    pending = Unsettled(1, "甲", 500, 9, "open_buy")

    def size(items=(), cash=5000000, held=3000):
        return remaining_capacity(
            result.limited,
            "甲",
            version=9,
            nav_fen=100000000,
            reference_fen=1000,
            held=held,
            free_fen=cash,
            pending=items,
        )

    assert size() == 2500
    assert size((pending,)) == 2000
    assert size((pending, pending)) == 2000
    assert size((pending, replace(pending, identifier=2))) == 1500
    assert size((pending,), cash=100_000) == 0
    assert size((pending,), cash=100_501) == 100
    assert size((pending,), cash=2_000_000) == 1900
    assert size(held=5301) == 100
    assert size(held=7000) == 0
    assert size((pending,), held=5100) is None
    assert size((pending, replace(pending, shares=300))) is None
    for bad in (
        dict(state="open_sell"),
        dict(state="cancel_requested"),
        dict(state="unknown"),
        dict(name="丙"),
        dict(version=7),
    ):
        assert size((replace(pending, **bad),)) is None


@pytest.mark.parametrize(
    "bad",
    [
        lambda: Budget((3000, 3000, 3001), 1000),
        lambda: Budget((6000, 0, 0), 4000),
        lambda: Budget((3000, 3000, 1000, 10), 2990),
        lambda: Budget((3000, 3000, -1), 4001),
        lambda: Target((True, 0, 0, 0, 0), 9999),
        lambda: Target((2001, 0, 0, 0, 0), 7999),
        lambda: Target((500, 0, 0, 0), 9500),
        lambda: Target((0,) * 5, 9900),
        lambda: Limits(stock=1501),
        lambda: Limits(industry=3501),
        lambda: Limits(invested=9501),
        lambda: Limits(industries=(1, 2, 0, 0, 0)),
        lambda: Limits(stock=1.5),
    ],
)
def test_ambiguous_and_incomplete_targets_do_not_create_a_wider_mandate(bad):
    with pytest.raises(ValueError):
        bad()


def test_monthly_absolute_difference_includes_reserve_and_emergency_is_one_way():
    moved = Budget((3000, 3500, 2500), 1000)
    reduced = Budget((3000, 3500, 0), 3500)
    assert OLD.transfer(moved) == 500
    assert moved.transfer(reduced) == 2500
    assert moved.reduce(reduced) == 2500
    for source, target in ((OLD, moved), (reduced, moved), (OLD, OLD), (OLD, reduced)):
        with pytest.raises(PermissionError):
            source.reduce(target)
