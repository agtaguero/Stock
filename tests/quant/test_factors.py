"""Independent expectations use holdings and cash values, not the adjusted-price code."""

from dataclasses import replace
from decimal import Decimal

import pytest
from hypothesis import given
from hypothesis import strategies as st

from services.quant import run_fixture
from services.quant.datasets import CLOSE, SPLIT, ShareChange, freeze
from services.quant.factors import minute_volume, price_factors
from services.quant.fixtures import (
    AS_OF,
    DAYS,
    MINUTE,
    MINUTE_DAYS,
    SYMBOL,
    observation,
    sample_facts,
)


def snapshot(facts):
    return freeze(facts, batch_id="test", sessions=DAYS, members=[SYMBOL], as_of=AS_OF)


def test_hand_audit_starting_with_100_shares():
    report = run_fixture()
    assert report["raw_close_fen"] == [2000, 1100, 1200]
    assert report["sample_share_counts"] == [100, 200, 200]
    assert report["comparable_close_yuan"] == [10, 11, 12]
    assert report["mean_price_yuan"] == 11

    start, middle, end = Decimal(100 * 20), Decimal(200 * 11), Decimal(200 * 12)
    first, second = 100 * (middle / start - 1), 100 * (end / middle - 1)
    assert report["simple_returns_pct"] == [10, float(round(second, 10))]
    assert report["return_pct"] == report["momentum_pct"] == 100 * (end / start - 1)
    # The population std of two observations is half their absolute difference.
    assert report["volatility_pct"] == float(round(abs(first - second) / 2, 10))
    assert report["gaps"] == []


def test_before_effective_date_uses_original_share_count_and_price():
    report = run_fixture(as_of="2026-12-25T07:00:00Z")
    assert report["sessions"] == ["2026-12-25"]
    assert report["raw_close_fen"] == [2000]
    assert report["comparable_close_yuan"] == [20]
    assert report["sample_share_counts"] == [100]
    assert report["return_pct"] is report["volatility_pct"] is None
    assert report["gaps"] == [{"field": "return", "reason": "insufficient_sessions"}]


@given(
    first=st.integers(1, 99999),
    middle=st.integers(1, 99999),
    last=st.integers(1, 99999),
    after=st.integers(1, 20),
    before=st.integers(1, 20),
)
def test_multiple_share_changes_are_applied_once(first, middle, last, after, before):
    prices = [
        observation(day, CLOSE, fen, "15:00:00")
        for day, fen in zip(DAYS, (first, middle, last), strict=True)
    ]
    # Own "before" shares at entry, "after" on day 2, twice that amount on day 3.
    a = observation(DAYS[1], SPLIT, ShareChange(before, after), "09:00:00")
    b = observation(DAYS[2], SPLIT, ShareChange(1, 2), "09:00:00")
    result = price_factors(snapshot([b, *prices, b, a]), SYMBOL)
    start, end = Decimal(first * before), Decimal(last * after * 2)
    assert result["return_pct"] == float(round(100 * (end - start) / start, 10))


@pytest.mark.parametrize("quality", ["conflict", "halted", "unknown", "missing_price"])
def test_interior_gap_is_never_imputed_or_skipped(quality):
    facts = [
        replace(row, quality=quality) if row.session_date == DAYS[1] and row.field == CLOSE else row
        for row in sample_facts()
    ]
    output = price_factors(snapshot(facts), SYMBOL)
    assert output["gaps"] == [{"day": DAYS[1], "field": CLOSE, "reason": quality}]
    assert output["raw_close_fen"] == [2000, None, 1200]
    assert output["simple_returns_pct"] == []
    for name in ("mean_price_yuan", "return_pct", "volatility_pct", "momentum_pct"):
        assert output[name] is None


def test_unknown_share_conversion_blocks_adjusted_results_only():
    facts = [
        replace(row, quality="conflict") if row.field == SPLIT else row for row in sample_facts()
    ]
    output = price_factors(snapshot(facts), SYMBOL)
    assert output["raw_close_fen"] == [2000, 1100, 1200]
    assert output["return_pct"] is None
    assert output["gaps"][0]["reason"] == "conflict"


def test_minute_volume_availability_and_units():
    open_minute = run_fixture(as_of="2026-12-29T10:32:59+08:00")
    assert open_minute["partial_volume_shares"] == 559_800
    assert open_minute["volume_shares"] is open_minute["volume_ratio"] is None
    assert "incomplete_minute" in {gap["reason"] for gap in open_minute["gaps"]}
    assert open_minute["raw_close_fen"][-1] is None
    for second in (0, 1, 5):
        closed = run_fixture(as_of=f"2026-12-29T10:33:{second:02d}+08:00")
        assert closed["partial_volume_shares"] is None
        assert closed["volume_shares"] == 564_200
        assert closed["mean_volume_shares"] == 70_000
        assert closed["volume_ratio"] == 5642 / 700 == 8.06
        assert closed["raw_close_fen"][-1] is None


def test_volume_missing_or_zero_baseline():
    without_one = [row for row in sample_facts() if row.session_date != MINUTE_DAYS[8]]
    zero = [
        replace(row, value=0)
        if row.session_date < DAYS[-1] and row.field.startswith("volume_shares")
        else row
        for row in sample_facts()
    ]
    for facts, reason in ((without_one, "missing_volume"), (zero, "zero_baseline")):
        totals = minute_volume(snapshot(facts), SYMBOL, MINUTE_DAYS, MINUTE)
        assert totals["volume_shares"] == 564_200
        assert totals["volume_ratio"] is None
        assert totals["gaps"][0]["reason"] == reason


def test_different_minute_or_instrument_must_not_fill_a_hole():
    wrong = [
        replace(row, field="volume_shares@10:33:00") if row.session_date == MINUTE_DAYS[6] else row
        for row in sample_facts()
    ]
    different = replace(
        sample_facts()[-1], instrument_id="SYNTH:OTHER", session_date=MINUTE_DAYS[6]
    )
    result = minute_volume(snapshot([*wrong, different]), SYMBOL, MINUTE_DAYS, MINUTE)
    assert result["volume_ratio"] is None
    assert result["gaps"][0]["day"] == MINUTE_DAYS[6]
