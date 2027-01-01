"""Regression checks for sorted full outer joins and upload-local parsing."""

import io
import json
from datetime import date
from itertools import product

import pytest

from services.market.export_table import (
    TableError,
    _lines,
    dated_symbol,
    read_table,
)
from services.market.file_comparison import prepare
from services.market.imports import parse_daily

HEADER = "date,code,open,high,low,close,preclose,volume,amount,adjustflag,tradestatus"
BARS = {
    "-": "",
    "H": "11,11,11,11,11,0,0,3,0",
    "T": "11,13,10,12,11,360,4200,3,1",
    "M": "11,13,10,12,,360,,3,1",
    "D": "11,13,10,12.01,11,360,4200,3,1",
}


def test_all_pairs_with_suspensions_at_the_edges_and_no_inferred_previous_close():
    # Independent table, columns and rows both in the order - H T M D.
    expected = (
        "- onlyB onlyB onlyB onlyB",
        "onlyA halted conflict conflict conflict",
        "onlyA conflict equal incomplete different",
        "onlyA conflict incomplete incomplete different",
        "onlyA conflict different different equal",
    )
    states = {"-": "absent", "H": "suspended", "T": "traded", "D": "traded", "M": "traded"}
    categories = [row.split() for row in expected]
    left, right = [], []
    keys = {}
    for n, (a, b) in enumerate(product(BARS, repeat=2), 1):
        code = f"{n:06d}"
        kind = categories[(n - 1) // 5][(n - 1) % 5]
        if kind == "-":
            continue
        for name, table in ((a, left), (b, right)):
            if name != "-":
                table.append(f"20251226,sz.{code},{BARS[name]}")
        keys[code + ".SZ"] = kind, states[a], states[b]
    # A code having only suspensions must count towards the span and symbol count.
    for table in (left, right):
        table.extend([f"20251225,sz.000099,{BARS['H']}", f"20251230,sz.000099,{BARS['H']}"])
        table.append(table[-1])

    def data(rows):
        return ("\r\n".join((HEADER, *rows)) + "\r\n").encode()

    result = prepare(data(reversed(left)), data(right))
    report = result.page()
    assert report.union == 26 and report.pairedTrades == 9
    assert report.a.symbols == report.b.symbols == 21
    for span in (report.a, report.b):
        assert span.first == "2025-12-25" and span.last == "2025-12-30"
        assert (span.duplicates, span.suspended, span.trades) == (1, 7, 15)
    assert {x.field: x.missing for x in report.fields if x.missing} == {
        "preCloseFen": 5,
        "amountFen": 5,
    }
    assert sum(x.different for x in report.fields) == 4
    actual = {}
    for kind, rows in result.groups.items():
        assert rows == sorted(rows)
        for code, day, x, y, issues in rows:
            if code == "000099.SZ":
                assert kind == "halted"
                continue
            assert day == "2025-12-26"
            actual[code] = kind, x, y
            if kind == "incomplete":
                assert [field for field, _, _ in issues] == ["preCloseFen", "amountFen"]
    assert keys == actual


@pytest.mark.parametrize("ending", ["", "\r", "\n", "\r\n"])
def test_physical_line_length_includes_delimiters_and_fails_lazily(ending):
    n = 2048 - len(ending)
    for width in (n - 1, n, n + 1):
        data = 'name\r\n"中' + "文" * (width - 3) + '"' + ending
        _, _, records = read_table(data.encode("gb18030"))
        if width > n:
            with pytest.raises(TableError, match="2,048"):
                list(records)
        else:
            assert list(records) == [["中" + "文" * (width - 3)]]
    _, _, records = read_table(b"a,b\r1,2\r\n" + b"x" * 500_000)
    rows = iter(records)
    assert next(rows) == ["1", "2"]
    with pytest.raises(TableError, match="2,048"):
        next(rows)


def test_cr_lf_mixtures_match_universal_newlines_verbatim():
    for raw in product(("\r", "\n", "x", "\u2028", "\u000b", '"'), repeat=5):
        text = "".join(raw)
        assert list(_lines(text)) == list(io.StringIO(text, newline=""))


@pytest.mark.parametrize(
    "code,good,bad",
    [
        ("600000.SH", "1990-12-19", "1990-12-18"),
        ("920001.BJ", "2024-04-22", "2024-04-19"),
        ("830001.BJ", "2025-09-30", "2025-10-09"),
        ("430001.BJ", "2021-11-15", "2021-11-12"),
    ],
)
def test_a_cached_code_is_still_validated_on_each_date(code, good, bad):
    assert dated_symbol(code.lower(), date.fromisoformat(good)) == code
    with pytest.raises(TableError, match="号段"):
        dated_symbol(code, date.fromisoformat(bad))
    raw = f"ts_code,trade_date,open,high,low,close,vol\n{code},{good},10,10,10,10,1\n{code},{bad},10,10,10,10,1\n"
    with pytest.raises(TableError, match="第 3 行 · 代码不在"):
        parse_daily(raw.encode())


def test_even_an_unused_column_has_a_limit_and_json_retains_strict_types():
    fields = "ts_code,trade_date,open,high,low,close,vol,ah_vol"
    bar = "000001.SZ,20251226,11,13,10,12,1,"
    for extra, issue in [("x" * 65, "字段过长"), ("x" * 65 + ",too many", "列数")]:
        with pytest.raises(TableError, match=f"第 2 行 · {issue}"):
            parse_daily(f"{fields}\n{bar}{extra}".encode())
    for value in (True, [], {}, "y" * 65):
        body = {"fields": fields.split(","), "items": [[*bar.split(",")[:-1], value]]}
        with pytest.raises(TableError, match="类型不符|仅接受"):
            parse_daily(json.dumps({"code": 0, "data": body}).encode())
