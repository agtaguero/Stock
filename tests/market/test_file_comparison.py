"""No database. Compare all dated keys even when ordering, prices and volume units differ."""

import json
from pathlib import Path

import pytest

from services.market.file_comparison import PAGE_SIZE, compare_envelope, compare_files
from services.market.imports import MAX_BYTES, DailyImportError

EXAMPLES = Path(__file__).resolve().parents[2] / "docs" / "evidence" / "p14" / "examples"
RAW = (EXAMPLES / "01-fictional-raw.csv").read_bytes()
TS = (EXAMPLES / "02-fictional-tushare.csv").read_bytes()
BAO = (EXAMPLES / "03-fictional-baostock.csv").read_bytes()
HALT = b"2025-12-29,sz.000001,11,11,11,11,11,0,0,3,0"
TRADE = b"2025-12-29,sz.000001,11,13,10,12,11,360,4200,3,1"


def group(result, kind):
    return next(g for g in result.groups if g.kind == kind)


def test_correct_shared_prices_can_still_have_one_sided_change_warnings():
    examples = EXAMPLES.parents[1] / "p17" / "examples"
    a = (examples / "08-fictional-reference.csv").read_bytes()
    b = (examples / "09-fictional-crosscheck.csv").read_bytes()
    forward, reverse = compare_files(a, b), compare_files(b, a)
    assert forward.a == reverse.b and forward.b == reverse.a
    assert len(forward.a.warnings) == 5 and len(forward.b.warnings) == 2
    assert any("涨跌幅与重算结果不符" in w for w in forward.a.warnings)
    assert not any("涨跌幅" in w for w in forward.b.warnings)
    for result in (forward, reverse):
        assert result.pairedTrades == result.union == 3
        assert group(result, "equal").count == 2
        assert group(result, "different").count == 0
        [row] = group(result, "incomplete").examples
        assert row.date == "2025-12-31"
        [issue] = row.issues
        assert issue.field == "preCloseFen" and issue.a is None and issue.b is None
        assert sum(field.equal for field in result.fields) == 20
        assert sum(field.missing for field in result.fields) == 1


def test_pair_covers_entire_union_in_both_directions():
    extra = b"600000.SH,20251230,11,13,10,12,3.6,4.2,11\n"
    first = compare_files(RAW, TS + extra + extra)
    reverse = compare_files(TS + extra + extra, RAW)
    assert not first.sameFormatFamily and not first.identicalBytes
    assert first.b.duplicates == 1 and first.b.symbols == 2
    assert first.a == reverse.b and reverse.a == first.b
    counts = {"different": 1, "incomplete": 1, "onlyA": 1, "onlyB": 1, "equal": 1}
    for result in (first, reverse):
        assert result.union == 5 and result.pairedTrades == 3
        assert {g.kind: g.count for g in result.groups if g.count} == counts
        assert all(f.equal + f.different + f.missing == 3 for f in result.fields)
        assert sum(f.different for f in result.fields) == 1
        assert sum(f.missing for f in result.fields) == 1
        assert group(result, "incomplete").examples[0].issues[0].field == "preCloseFen"
    assert group(first, "onlyA").examples[0].date == "2025-12-26"
    assert group(first, "onlyB").examples[0].symbol == "600000.SH"
    assert group(first, "onlyA").examples[0].symbol == group(reverse, "onlyB").examples[0].symbol
    pair = group(first, "different").examples[0]
    assert pair.date == "2025-12-30"
    assert [x.model_dump() for x in pair.issues] == [dict(field="closeFen", a=1200, b=1201)]
    rev = group(reverse, "different").examples[0].issues[0]
    assert (rev.a, rev.b) == (1201, 1200)


def test_missing_is_never_zero_even_in_identical_bytes_and_difference_takes_priority():
    same = compare_files(RAW, RAW)
    assert same.identicalBytes and same.sameFormatFamily
    assert group(same, "equal").count == 3
    assert group(same, "incomplete").count == 1
    mixed = compare_files(RAW, TS.replace(b"29,11,13,10,12,", b"29,11,13,10,11.99,"))
    assert group(mixed, "different").count == 2 and group(mixed, "incomplete").count == 0
    assert [x.field for x in group(mixed, "different").examples[0].issues] == [
        "closeFen",
        "preCloseFen",
    ]


def test_suspension_is_distinct_from_missing_traded_and_equal():
    halted = BAO.replace(TRADE, HALT)
    assert not group(compare_files(halted, halted), "halted").examples
    assert group(compare_files(halted, halted), "halted").count == 1
    result = compare_files(halted, BAO)
    assert result.a.suspended == 1 and result.pairedTrades == 3
    mismatch = group(result, "conflict").examples[0]
    assert (mismatch.a, mismatch.b, mismatch.issues) == ("suspended", "traded", [])
    absent = group(compare_files(BAO.replace(TRADE + b"\n", b""), halted), "onlyB").examples[0]
    assert (absent.a, absent.b) == ("absent", "suspended")


def test_paging_and_code_filters_do_not_change_totals_or_return_private_data():
    def payload(symbols):
        return (
            "exchange,code,trade_date,name,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment\n"
            + "".join(f"SZ,{n},20251229,PRIVATE,11,13,10,12,11,360,4200,raw\n" for n in symbols)
        ).encode()

    a = payload(reversed(range(300000, 300601)))
    b = payload(range(300600, 301102))
    result = compare_envelope(len(a).to_bytes(4, "big") + a + b)
    assert result.union == 1102 and result.pairedTrades == 1
    assert group(result, "onlyA").count == 600 and group(result, "onlyB").count == 501
    assert [x.symbol for x in group(result, "onlyA").examples] == [
        f"{n}.SZ" for n in range(300000, 300000 + PAGE_SIZE)
    ]
    more = compare_files(a, b, kind="onlyB", page=26)
    assert more.groups[0].count == result.groups[0].count
    last = group(more, "onlyB")
    assert last.page == 26 and last.matched == 501 and len(last.examples) == 1
    assert last.examples[0].symbol == "301101.SZ"
    assert group(more, "onlyA").page == 1
    code = compare_files(a, b, query="3005", kind="onlyA", page=5)
    filtered = group(code, "onlyA")
    assert filtered.count == 600 and filtered.matched == 100
    assert filtered.examples[-1].symbol == "300599.SZ"
    assert code.fields == result.fields and code.union == result.union
    for q, count in (("300601.SZ", 1), ("300601.BJ", 0), ("0000", 0)):
        scoped = compare_files(a, b, query=q)
        assert scoped.query == q and group(scoped, "onlyB").matched == count
    for page in (0, 6, 1001):
        with pytest.raises(DailyImportError, match="页码"):
            compare_files(a, b, query="3005", kind="onlyA", page=page)
    assert "PRIVATE" not in result.model_dump_json()
    assert compare_files(b, a).union == result.union


def test_tushare_serializations_do_not_count_as_independent_providers():
    head, *rows = TS.decode().splitlines()
    obj = {
        "code": 0,
        "msg": None,
        "data": {"fields": head.split(","), "items": [r.split(",") for r in reversed(rows)]},
    }
    pair = compare_files(TS, json.dumps(obj).encode())
    assert pair.sameFormatFamily and not pair.identicalBytes
    assert group(pair, "equal").count == 3


@pytest.mark.parametrize(
    "a,b,side",
    [
        (RAW, b"PRIVATE", "B"),
        (b"PRIVATE", BAO, "A"),
        (RAW.replace(b",adjustment", b"").replace(b",raw", b""), TS, "A"),
    ],
)
def test_invalid_input_never_returns_partial_results(a, b, side):
    with pytest.raises(DailyImportError, match=f"文件 {side}") as exc:
        compare_files(a, b)
    assert "PRIVATE" not in str(exc.value)


@pytest.mark.parametrize(
    "body",
    [
        b"",
        b"x",
        b"\0\0\0\0ab",
        b"\0\0\0\2ab",
        b"\0\0\0\xffab",
        (MAX_BYTES + 1).to_bytes(4, "big") + b"ab",
    ],
)
def test_both_slices_need_separate_limits(body):
    with pytest.raises(DailyImportError, match="4 MiB"):
        compare_envelope(body)


def test_derived_pages_have_global_totals_no_labels_and_independent_examples():
    from services.market.file_comparison import prepare

    def build(low, high, value):
        rows = [
            "exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment,name"
        ]
        for n in reversed(range(low, high)):
            rows.append(f"SZ,{n},20251229,11,13,10,{value},11,360,4200,raw,PRIVATE")
        return ("\n".join(rows) + "\n").encode()

    index = prepare(build(300000, 300120, 12), build(300040, 300131, 13))
    assert "PRIVATE" not in repr(index)
    assert index.paired == 80
    first = index.page()
    first.groups[0].examples[0].issues.clear()
    first.a.warnings.append("CHANGED")
    second = index.page()
    assert len(second.groups[0].examples[0].issues) == 1 and "CHANGED" not in second.a.warnings
    for prefix in ("", "300", "3000", "30004", "300049", "300049.SZ", "300049.SH", "600001"):
        for kind, start, stop in (
            ("onlyA", 300000, 300040),
            ("different", 300040, 300120),
            ("onlyB", 300120, 300131),
        ):
            expected = [f"{n}.SZ" for n in range(start, stop) if f"{n}.SZ".startswith(prefix)]
            found = []
            for i in range(max(1, (len(expected) + PAGE_SIZE - 1) // PAGE_SIZE)):
                page = index.page(prefix, kind, i + 1)
                g = group(page, kind)
                assert g.matched == len(expected) and g.count == stop - start
                found.extend(row.symbol for row in g.examples)
                assert page.fields == second.fields
            assert found == expected


@pytest.mark.parametrize("page", (0, 1001))
def test_reject_bad_pages_before_parsing_either_file(page):
    with pytest.raises(DailyImportError, match="页码"):
        compare_files(b"bad", b"bad", page=page)
    with pytest.raises(DailyImportError, match="页码"):
        compare_envelope((3).to_bytes(4, "big") + b"badbad", page=page)
