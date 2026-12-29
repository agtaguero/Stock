"""No external files or network are involved in this comparison."""

from decimal import Decimal

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from services.market.income import _amount, review_income

from .statement_parse import SOURCES, compare, fixture, timings


def test_compare_readers_keeps_timing_and_result_checks_separate():
    result = compare(review_income, rounds=2, n=3)
    assert len(result["trials"]) == 32
    assert all(set(row) == {"source", "name", "cpu_us", "elapsed_us"} for row in result["trials"])
    assert list(timings(result)) == list(SOURCES)
    for source in SOURCES:
        observed = [r["name"] for r in result["trials"] if r["source"] == source]
        assert observed == [
            "before",
            "after",
            "after",
            "before",
            "after",
            "before",
            "before",
            "after",
        ]


def test_unequal_currency_at_the_same_price_is_rejected_by_benchmark():
    def changed(data, **kwargs):
        result = review_income(data, **kwargs)
        result.entries[0] = result.entries[0].model_copy(update={"profit_unit": "万元"})
        return result

    with pytest.raises(ValueError, match="outputs differ"):
        compare(changed, rounds=1, n=3)


def test_statement_profile_files_match_the_desktop_workload():
    assert len(fixture("common")) == 172188 and len(fixture("vendor")) == 128110
    for source in SOURCES:
        rows = review_income(fixture(source))
        assert len(rows.entries) == 2000 and not rows.duplicates
    for bad in (0, 2001):
        with pytest.raises(ValueError):
            fixture("varied", bad)


@settings(max_examples=256, deadline=None)
@given(
    st.booleans(),
    st.text("0123456789", min_size=1, max_size=20),
    st.text("0123456789", max_size=12),
)
def test_all_decimal_digits_survive_normalization(negative, integer, fraction):
    text = ("-" if negative else "") + integer + ("." + fraction if fraction else "")
    value = _amount(text)
    number = Decimal(text)
    assert value is not None and Decimal(value) == number
    if not number:
        assert value == "0"
    assert _amount(value) == value


@pytest.mark.parametrize("spelling", ["-00000000", "000.0000", "-0.000000000000", "-0", "000"])
def test_all_spellings_of_zero_are_identical(spelling):
    assert _amount(spelling) == "0"
