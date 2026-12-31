"""CSV and JSON share the same cell limits, including optional or unused columns."""

import pytest

from services.market.export_table import TableError, table_fields


class _DerivedText(str):
    pass


def test_preserve_lexical_fields_and_convert_only_json_integers_and_nulls():
    values = ["000001.SZ", " 001.00 ", -7, 0, None, "亿" * 64, 10**63]
    fields = ["symbol", "decimal", "count", "zero", "absent", "notes", "integer"]
    assert table_fields(fields, values) == {
        "symbol": "000001.SZ",
        "decimal": " 001.00 ",
        "count": "-7",
        "zero": "0",
        "absent": "",
        "notes": "亿" * 64,
        "integer": "1" + "0" * 63,
    }


@pytest.mark.parametrize(
    "value", [True, False, 1.2, _DerivedText("1"), b"0", [], {}, "亿" * 65, -(10**63), 10**64]
)
def test_reject_ineligible_cells_without_echoing_their_contents(value):
    with pytest.raises(TableError, match="^字段过长或类型不符。$"):
        table_fields(["code", "other"], ["000001.SZ", value])


@pytest.mark.parametrize("values", [[], ["1", "2"], ("1",), "1"])
def test_require_one_list_element_per_column(values):
    with pytest.raises(TableError, match="列数与表头不一致"):
        table_fields(["code"], values)


@pytest.mark.parametrize("newline", ["\r", "\n", "\r\n"])
def test_unquoted_records_preserve_strict_reader_semantics(newline):
    import csv
    from itertools import product

    from services.market.export_table import read_table

    cells = ("", " ", " 1 ", "001", "中文", "a\t", "\u00a0", "A\u2028B", "\\", "＂")
    rows = [",".join(fields) for fields in product(cells, repeat=3)]
    rows += ['"a,b","a""b",c', '1,2,"a b"', 'a,b,""', "中文, 1 ,尾"]
    data = newline.join(["one,two,three", *rows])
    _, header, lines = read_table(data.encode())
    assert header == ["one", "two", "three"]
    assert list(lines) == [
        [field.strip(" ") for field in next(csv.reader([row], strict=True))] for row in rows
    ]
    for blank in ("", '"a', '"x"x,a'):
        bad = newline.join(["one,two,three", "a,b,c", blank, "x,y,z"])
        with pytest.raises(TableError, match="第 3 行"):
            list(read_table(bad.encode())[2])
