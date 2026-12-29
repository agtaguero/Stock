"""Exercise date and scope with fictional daily bars. Never fetch a publication."""

import json
import sys
from datetime import date
from pathlib import Path

import pytest

from services.market.export_table import TableError

from . import print_comparison as paper

EXAMPLES = Path(__file__).resolve().parents[2] / "docs/evidence/p17/examples"
DAILY = EXAMPLES / "08-fictional-reference.csv"
PRINT = EXAMPLES / "10-fictional-periodical.csv"
HEADER = "published,trade_date,weekday,scope,ts_code,close,pct_chg\n"
REF = "2025-12-31,2025-12-30,2,context,300001.SZ,12.10,1.68"


def check(*entries: str, daily: bytes | None = None, cutoff: date | None = None):
    data = (HEADER + "\n".join(entries) + "\n").encode("utf-8-sig")
    result = paper.compare(DAILY.read_bytes() if daily is None else daily, data, cutoff=cutoff)
    summary = json.dumps(result)
    assert "300001" not in summary and "12.10" not in summary and "2025" not in summary
    return [record["status"] for record in result["records"]]


def test_examples_and_late_publications(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["test", str(DAILY), str(PRINT)])
    paper.main()
    result = json.loads(capsys.readouterr().out)
    assert result["daily_keys"] == 3 and result["daily_reported_discrepancies"] == 1
    assert result["matched_table"] == 1 and result["matched_context"] == 0
    assert [row["status"] for row in result["records"]] == [
        "matched",
        "change_mismatch",
        "no_reference",
        "weekday_conflict",
    ]
    assert check(REF, cutoff=date(2025, 12, 30)) == ["later_publication"]
    assert check(REF, cutoff=date(2025, 12, 31)) == ["matched"]


@pytest.mark.parametrize(
    ("record", "reason"),
    [
        (REF.replace("12.10", "12.09"), "close_mismatch"),
        (REF.replace("1.68", "0.83"), "change_mismatch"),
        (REF.replace("1.68", "0.83").replace("12.10", "12"), "both_mismatch"),
        (REF.replace("300001", "300002"), "absent"),
        (REF.replace(",2,", ",1,"), "weekday_conflict"),
        (REF.replace(",2,", ",2/1,"), "weekday_conflict"),
        (REF.replace("12-31", "12-29"), "before_session"),
        (REF.replace("12-30,2", "12-28,7"), "closed"),
        (REF.replace("2025-12-30,2", "2004-12-30,4"), "unknown_calendar"),
        (REF.replace("12-30,2", "12-31,3"), "close_mismatch_no_reference"),
        (REF.replace("2025-12-31", "9999-12-31"), "later_publication"),
    ],
)
def test_price_never_selects_a_day(record, reason):
    assert check(record) == [reason]


def test_repeated_sources_and_quarantined_rows():
    assert check(REF, REF.replace("context", "table")) == ["multiple_entries"] * 2
    assert check(REF, REF.replace(",2,", ",3,")) == ["matched", "weekday_conflict"]
    assert check(REF, REF.replace("2025-12-31", "2026-01-02"), cutoff=date(2025, 12, 31)) == [
        "matched",
        "later_publication",
    ]


@pytest.mark.parametrize(("close", "percent"), [("7.99", "−0.13"), ("8.01", "+0.13")])
def test_integer_rounding_on_each_side(close, percent):
    raw = f"ts_code,trade_date,open,high,low,close,pre_close,vol\n300001.SZ,20251230,8,8.01,7.99,{close},8,1\n".encode()
    assert check(REF.replace("12.10", close).replace("1.68", percent), daily=raw) == ["matched"]


@pytest.mark.parametrize("bad", ["=5+3", "NaN", "1.234", "0.00%", "-", "%", "1e1", ""])
def test_invalid_value_is_not_treated_as_absent_or_echoed(bad):
    with pytest.raises(TableError, match="第 1 条") as problem:
        check(REF.replace("1.68", bad))
    assert not bad or bad not in str(problem.value)


@pytest.mark.parametrize(
    "bad",
    [
        REF.replace("2025-12-30", "20251230"),
        REF.replace("2025-12-30", "2025-02-30"),
        REF.replace("12.10", "0"),
        REF.replace("12.10", "1.234"),
        REF.replace("context", "guess"),
        REF.replace(",2,", ",8,"),
        REF.replace(".SZ", ""),
        REF + ",extra",
    ],
)
def test_malformed_sidecar(bad):
    with pytest.raises(TableError):
        check(bad)


def test_reject_empty_or_duplicate_header():
    for raw in [HEADER, HEADER.replace("close", "scope") + REF]:
        with pytest.raises(TableError):
            paper.compare(DAILY.read_bytes(), raw.encode())
