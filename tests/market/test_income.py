"""Only synthetic, local statement rows. No account, application state or model."""

import json
from datetime import date
from pathlib import Path

import pytest

from services.market.export_table import TableError
from services.market.income import MAX_REPORTS, review_income

EXAMPLE = (
    Path(__file__).resolve().parents[2] / "docs/evidence/p15/examples/06-fictional-income.csv"
).read_bytes()
HEAD = b"ts_code,ann_date,f_ann_date,end_date,report_type,comp_type,basic_eps,diluted_eps"
ROW = b"600001.SH,20250427,20250426,20241231,1,2,0.4600,0.46"
TODAY = date(2025, 4, 27)


def test_income_does_not_invent_times_units_or_a_parent_profit_from_eps():
    # Statements can be announced on non-trading days. The two announcement
    # dates and a period date are three separate fields.
    raw = b"\xef\xbb\xbf" + HEAD + b"\n" + ROW + b"\n" + ROW.replace(b"0.4600", b"0.46")
    review = review_income(raw, today=TODAY)
    assert review.format == "csv" and review.duplicates == 1
    (item,) = review.entries
    assert item.line == 2 and item.period == "2024-12-31"
    assert item.actual == "2025-04-26" and item.announced == "2025-04-27"
    assert item.symbol == "600001.SH" and item.report == 1 and item.industry == "2"
    assert item.basic == item.diluted == "0.46"
    assert item.parent is item.total is item.minority is item.residual is None


def test_distinct_same_day_values_remain_distinct_even_when_update_flag_matches():
    raw = HEAD + b"\n" + ROW + b"\n" + ROW.replace(b"0.4600", b"-0.460000000001")
    result = review_income(raw, today=TODAY)
    assert result.duplicates == 0
    assert [x.basic for x in result.entries] == ["0.46", "-0.460000000001"]


def test_rounded_restatement_keeps_the_signed_gap_and_both_sides_of_the_notice():
    # The amounts add exactly in yuan. In a report denominated in CNY 10,000,
    # rounding each to two decimal places leaves a signed difference.
    fields = (
        b"ts_code,ann_date,f_ann_date,end_date,report_type,n_income,n_income_attr_p,minority_gain"
    )
    original = b"600001.SH,,20250131,20241231,1,"
    correction = b"600001.SH,,20250426,20241231,1,"
    yuan = [fields, original + b"81950,65040,16910", correction + b"-30180,-20140,-10040"]
    rounded = [fields, correction + b"8.20,6.50,1.69", correction + b"-3.02,-2.01,-1.00"]
    raw = review_income(b"\n".join(yuan), today=TODAY)
    notice = review_income(b"\n".join(rounded), today=TODAY)
    assert [row.residual for row in raw.entries] == ["0", "0"]
    assert notice.duplicates == 0
    assert [row.residual for row in notice.entries] == ["0.01", "-0.01"]
    assert [row.actual for row in notice.entries] == ["2025-04-26"] * 2
    assert all(row.announced is None for row in notice.entries)


def test_different_scopes_and_missing_dates_and_exact_residuals():
    result = review_income(EXAMPLE)
    assert result.duplicates == 1
    original, second, standalone, negative, single = result.entries
    assert original.period == second.period == standalone.period
    assert original.report == second.report == negative.report == 1
    assert original.residual == negative.residual == "0" and second.residual == "0.01"
    assert original.parent == "1234000" and second.parent == "1056000"
    assert negative.parent == "-201400"
    assert second.update == "1" and original.update == "0"
    assert standalone.report == 6 and standalone.residual is None
    assert single.actual is single.minority is single.residual is None
    assert single.announced == "2025-04-30"


def test_json_numbers_stay_exact_even_beyond_safe_browser_integer():
    data = {
        "code": 0,
        "msg": None,
        "data": {
            "fields": HEAD.decode().split(",") + ["n_income", "n_income_attr_p", "minority_gain"],
            "items": [
                ROW.decode().split(",")
                + [90112992547409930007, 90112992547409930006, 0.999999999999]
            ],
        },
    }
    review = review_income(json.dumps(data).encode(), today=TODAY)
    (item,) = review.entries
    assert item.residual == "0.000000000001"
    assert item.total == "90112992547409930007" and item.line == 1
    assert review.format == "json"
    data["data"]["has_more"] = True
    with pytest.raises(TableError, match="分页"):
        review_income(json.dumps(data).encode())


@pytest.mark.parametrize(
    "source,bad",
    [
        (b"20241231", b"20241230"),
        (b"20241231", b"20250630"),
        (b"20241231", b""),
        (b"20250426", b"20250428"),
        (b"20250426", b"20250229"),
        (b"20250427,20250426", b","),
        (b"600001.SH", b"PRIVATE"),
        (b",1,2,", b",13,2,"),
        (b",1,2,", b",1,8,"),
        (b"0.4600", b"NaN"),
        (b"0.4600", b"0.1234567891234"),
        (b"0.4600", b"1e2"),
        (b"0.4600", b"=PRIVATE()"),
        (b"0.4600,0.46", b","),
    ],
)
def test_invalid_rows_are_rejected_without_echoing_their_contents(source, bad):
    with pytest.raises(TableError, match="第 3 行") as err:
        review_income(HEAD + b"\n" + ROW + b"\n" + ROW.replace(source, bad), today=TODAY)
    assert "PRIVATE" not in str(err.value)


@pytest.mark.parametrize(
    "data",
    [
        b"",
        HEAD,
        HEAD + b",token\n" + ROW + b",PRIVATE",
        HEAD.replace(b"basic_eps", b"ann_date") + b"\n" + ROW,
        HEAD + b"\n" + ROW + b",PRIVATE",
        b'{"token":"PRIVATE"}',
    ],
)
def test_reject_incomplete_files_and_unknown_columns(data):
    with pytest.raises(TableError) as err:
        review_income(data)
    assert "PRIVATE" not in str(err.value)


def test_financial_file_bound_is_applied_before_deduplication():
    raw = HEAD + (b"\n" + ROW) * MAX_REPORTS
    assert review_income(raw).duplicates == MAX_REPORTS - 1
    with pytest.raises(TableError, match="2,000"):
        review_income(raw + b"\n" + ROW)
