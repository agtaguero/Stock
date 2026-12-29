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
