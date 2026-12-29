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


DISCLOSURES = Path(__file__).resolve().parents[2] / "docs/evidence/p16/examples"
CHINESE = (DISCLOSURES / "disclosure-template.csv").read_text().strip()
DEMO = "300001.SZ,20241231,20250426,合并累计,万元,132.200001,105.6,26.6,元/股,0.81,0.80"


def test_manual_statement_with_currency_and_separate_eps_units():
    manual = (DISCLOSURES / "07-fictional-ten-thousands.csv").read_bytes()
    result = review_income(manual, today=date(2025, 12, 31))
    assert result.format == "disclosure" and len(result.entries) == 4
    assert result.duplicates == 0 and [r.report for r in result.entries] == [1, 6, 1, 1]
    assert [r.residual for r in result.entries] == ["0.000001", None, "0", None]
    first = result.entries[0]
    assert first.line == 2 and first.announced is None and first.actual == "2025-04-29"
    assert first.profit_unit == "万元" and first.eps_unit == "元/股"
    assert first.total == "132.200001" and first.basic == "0.81"
    assert result.entries[2].parent == "-20.14"
    old = review_income(EXAMPLE, today=date(2025, 12, 31))
    assert old.format == "csv"
    assert all(row.profit_unit is None and row.eps_unit is None for row in old.entries)


@pytest.mark.parametrize("encoding", ["utf-8-sig", "gb18030"])
@pytest.mark.parametrize("alias", ["归母净利润", "归属于母公司所有者的净利润"])
def test_transcribed_alias_and_unit_preservation(encoding, alias):
    names = CHINESE.replace("归属于母公司股东的净利润", alias)
    raw = "\n".join(
        [
            names,
            DEMO,
            DEMO,
            DEMO.replace("万元", "元"),
            DEMO.replace("万元", "亿元"),
            DEMO.replace("万元", "百万元"),
        ]
    )
    result = review_income(raw.encode(encoding), today=TODAY)
    assert result.duplicates == 1
    assert [row.profit_unit for row in result.entries] == ["万元", "元", "亿元", "百万元"]
    assert [row.line for row in result.entries] == [2, 4, 5, 6]
    assert all(row.parent == "105.6" for row in result.entries)


def test_parent_company_is_never_checked_as_consolidated_and_eps_can_stand_alone():
    lines = [
        CHINESE,
        "300001.SZ,20241231,20250426,母公司累计,元,-23.03,,,,,",
        "300001.SZ,20241231,20250426,合并累计,,,,,元/股,-0.007,",
    ]
    result = review_income("\n".join(lines).encode(), today=TODAY)
    assert [row.residual for row in result.entries] == [None, None]
    assert result.entries[0].total == "-23.03" and result.entries[0].eps_unit is None
    assert result.entries[1].profit_unit is None and result.entries[1].basic == "-0.007"


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("万元", ""),
        ("万元", "人民币"),
        ("万元", "美元"),
        ("万元", "万元/股"),
        ("元/股", "分/股"),
        ("元/股", ""),
        ("元/股", "元"),
        ("合并累计", "合并"),
        ("合并累计", "单季"),
        ("合并累计", "母公司累计"),
        ("20250426", ""),
        ("20250426", "20250229"),
        ("20250426", "20250428"),
        ("20241231", "20241230"),
        ("300001.SZ", "300001.SH"),
        ("105.6", "=PRIVATE()"),
        ("132.200001", "1E10"),
    ],
)
def test_no_repair_or_partial_success_for_invalid_transcriptions(before, after):
    raw = "\n".join([CHINESE, DEMO, DEMO.replace(before, after)])
    with pytest.raises(TableError, match="第 3 行") as error:
        review_income(raw.encode(), today=TODAY)
    assert "PRIVATE" not in str(error.value)


def test_manual_table_never_borrows_vendor_json_provenance_or_ambiguous_headers():
    fake = json.dumps(dict(code=0, data=dict(fields=CHINESE.split(","), items=[DEMO.split(",")])))
    for text in (
        CHINESE + "\n",
        fake,
        CHINESE + ",归母净利润\n" + DEMO + ",123",
        CHINESE + ",归属于母公司所有者的净利润\n" + DEMO + ",123",
        CHINESE.replace("归属于母公司股东的净利润", "归母净利润,归属于母公司所有者的净利润")
        + "\n"
        + DEMO
        + ",123",
        CHINESE + ",token\n" + DEMO + ",PRIVATE",
        CHINESE.replace("利润单位", "n_income") + "\n" + DEMO,
    ):
        with pytest.raises(TableError) as error:
            review_income(text.encode(), today=TODAY)
        assert "PRIVATE" not in str(error.value)


@pytest.mark.parametrize(
    "name",
    [
        "上期归属于母公司所有者的净利润",
        "扣非归母净利润",
        "归属于母公司所有者的净利润增减额",
        "归母净利润同比增减额",
        "归属于母公司所有者的净利润率",
        "归属于母公司所有者的净利润（上年同期）",
    ],
)
def test_similar_headings_are_not_substitutes_for_current_parent_income(name):
    header = CHINESE.replace("归属于母公司股东的净利润", name)
    with pytest.raises(TableError):
        review_income((header + "\n" + DEMO).encode(), today=TODAY)
