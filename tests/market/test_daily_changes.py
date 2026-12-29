"""Only synthetic prices. Vendor change columns must never replace a file price."""

import json
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, localcontext

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from services.market.daily_changes import ReportedChanges
from services.market.file_comparison import compare_files
from services.market.imports import parse_daily
from services.market.instruments import SHANGHAI

NOW = datetime(2026, 12, 29, 16, tzinfo=SHANGHAI)
HEAD = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount"
A = "300001.SZ,20251229,12,12,12,12,12,0,0,1,1.20"
B = "300001.SZ,20251230,12,12.2,12,12.10,11.90,0.20,1.68,1,1.21"
BAD = B.replace(",0.20,1.68,", ",0.10,0.83,")
BAO = "date,code,open,high,low,close,preclose,volume,amount,adjustflag,tradestatus,pctChg"
END = "2025-12-29,sz.300001,12,12.1,11.9,11.9,12,100,1190,3,1,"


def data(*rows):
    return ("\n".join((HEAD, *rows)) + "\n").encode()


def issues(*rows):
    return [w for w in parse_daily(data(*rows), now=NOW).warnings if "数据第" in w]


def test_one_row_reference_wins_even_when_yesterday_reproduces_the_supplied_numbers():
    valid = parse_daily(data(A, B), now=NOW)
    bad = parse_daily(data(A, BAD), now=NOW)
    assert valid.rows == bad.rows
    assert valid.rows[0].close_fen == 1200
    assert valid.rows[1].pre_close_fen == 1190
    assert any("前收不同" in w for w in valid.warnings)
    assert not issues(A, B)
    amount, percent = issues(A, BAD)
    assert "涨跌额" in amount and "涨跌幅" in percent
    assert all("数据第 2 条" in m for m in (amount, percent))
    # Comparisons cover the seven stored fields. Alerts remain scoped to the input.
    result = compare_files(data(A, BAD), data(A, B))
    assert result.union == 2 and all(f.equal == 2 for f in result.fields)
    assert amount in result.a.warnings and percent in result.a.warnings
    assert result.b.warnings == list(valid.warnings)


def test_duplicates_and_reverse_input_keep_original_record_positions():
    batch = parse_daily(data(B, BAD, A, BAD), now=NOW)
    assert batch.duplicates == 2 and len(batch.rows) == 2
    assert all(w.startswith("2 条") and "第 2 条" in w for w in issues(B, BAD, A, BAD))
    assert all("第 1 条" in w for w in issues(BAD, A))


@pytest.mark.parametrize(
    ("change", "rate", "issue"),
    [
        ("+0.20", "1.680672269", ""),
        ("0.2000000", "1.675", ""),
        ("0.2000001", "1.68", "涨跌额"),
        ("-0.2", "1.68", "涨跌额"),
        ("0.2", "1.685", "涨跌幅"),
        ("", "-1.68", "涨跌幅"),
        ("0.20", "", ""),
        ("", "", ""),
        ("PRIVATE_CELL", "1%", "格式无法核对"),
        ("1e-2", "1.68", "格式无法核对"),
        ("—0.20", "1.68", "格式无法核对"),
        ("0.20", "0.0168", "涨跌幅"),
    ],
)
def test_advisories_are_independent_and_never_echo_text(change, rate, issue):
    found = issues(B.replace(",0.20,1.68,", f",{change},{rate},"))
    assert len(found) == int(bool(issue))
    assert all(issue in w and "PRIVATE_CELL" not in w for w in found)


def test_missing_reference_and_empty_advisory_fields():
    missing = B.replace(",11.90,", ",,")
    assert len(issues(A, missing)) == 1 and "缺文件前收" in issues(A, missing)[0]
    assert not issues(A, missing.replace(",0.20,1.68,", ",,,"))


def test_baostock_negative_change_and_suspension():
    halted = "2025-12-30,sz.300001,12,12,12,12,12,0,0,3,0,999"
    for percent in ("—0.833333", "−0.83", "-0.833", "0.83", "—"):
        batch = parse_daily(("\n".join((BAO, END + percent, halted)) + "\n").encode(), now=NOW)
        alerts = [x for x in batch.warnings if "数据第" in x]
        assert len(alerts) == int(percent in ("0.83", "—"))
        assert batch.skipped_suspensions == 1


def test_json_decimal_spelling_and_missing_rate():
    row = ["300001.SZ", "20251230", 12, 12.2, 12, 12.1, 11.9, 0.2, None, 1, 1.21]
    payload = {"code": 0, "data": {"fields": HEAD.split(","), "items": [row]}}

    def read():
        return parse_daily(json.dumps(payload).encode(), now=NOW).warnings

    assert not read()
    row[8] = 1.68
    assert not read()
    row[8] = 1.69
    assert len(read()) == 1 and "涨跌幅" in read()[0]


@pytest.mark.parametrize(
    ("close", "reference", "rate"),
    [(79999, 80000, "-0.00"), (19999, 20000, "-0.005"), (20001, 20000, "+0.005")],
)
def test_rounding_matches_desktop_for_small_moves(close, reference, rate):
    checker = ReportedChanges()
    checker.check(1, {"pct_chg": rate}, close, reference)
    assert not checker.warnings()


@settings(max_examples=128, deadline=None)
@given(st.integers(min_value=1, max_value=2**53 - 1), st.integers(min_value=1, max_value=2**53 - 1))
def test_rational_rounding_agrees_with_independent_decimal_calculation(close, reference):
    with localcontext() as ctx:
        ctx.prec = 64
        amount = Decimal(close - reference) / 100
        rate = (100 * Decimal(close - reference) / reference).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        if abs(rate) >= 10**18:
            return
        checker = ReportedChanges()
        checker.check(
            1, {"change": format(amount, "f"), "pct_chg": format(rate, "f")}, close, reference
        )
        assert not checker.warnings()
