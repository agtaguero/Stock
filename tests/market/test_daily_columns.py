"""Rotate every supported daily header. Position zero must be valid for every field."""

import json
from dataclasses import replace
from datetime import datetime

import pytest

from services.market.imports import DailyImportError, parse_daily
from services.market.instruments import SHANGHAI

NOW = datetime(2026, 12, 29, 16, tzinfo=SHANGHAI)
PRICE = dict(open="10.10", high="10.40", low="9.89", close="10.22")
CSV = dict(
    exchange="SZ",
    code="000001",
    trade_date="2026-12-29",
    **PRICE,
    volume_shares="12345",
    pre_close="10.00",
    amount_yuan="124684.50",
    name="测试",
    adjustment="不复权",
)
TS = dict(
    ts_code="000001.SZ",
    trade_date="20261229",
    **PRICE,
    vol="123.45",
    pre_close="10",
    amount="124.6845",
    change="0.21",
    pct_chg="2.1",
    ah_vol="",
    ah_amount="0",
)
BAO = dict(
    code="sz.000001",
    date="2026-12-29",
    **PRICE,
    volume="12345",
    preclose="10",
    amount="124684.50",
    pctChg="—2.2",
    adjustflag="3",
    tradestatus="1",
    isST="0",
    turn="0.1",
    peTTM="-1",
    pbMRQ="-2",
    psTTM="-3",
    pcfNcfTTM="-4",
)


def _pack(keys, rows, as_json):
    cells = [[row[key] for key in keys] for row in rows]
    if as_json:
        return json.dumps({"code": 0, "data": {"fields": keys, "items": cells}}).encode()
    return ("\n".join(",".join(row) for row in (keys, *cells)) + "\n").encode()


@pytest.mark.parametrize(("row", "as_json"), [(CSV, False), (TS, False), (BAO, False), (TS, True)])
def test_reordering_all_headers_preserves_units_warnings_and_advisories(row, as_json):
    rows = [row, row]
    if row is BAO:
        rows.insert(
            0,
            dict(
                row,
                date="2026-12-28",
                open="10",
                high="10",
                low="10",
                close="10",
                tradestatus="0",
                volume="0",
                amount="0",
            ),
        )
    elif as_json:
        rows[1] = dict(row, pre_close=10, ah_vol=None, ah_amount=0)
    fields = list(row)
    first = parse_daily(_pack(fields, rows, as_json), now=NOW)
    assert first.discrepancy_count == (0 if row is CSV else 2)
    assert first.duplicates == 1 and first.skipped_suspensions == int(row is BAO)
    assert first.rows[0].volume_shares == 12_345 and first.rows[0].amount_fen == 12_468_450
    for offset in range(len(fields)):
        rotated = fields[offset:] + fields[:offset]
        for order in (rotated, rotated[::-1]):
            current = parse_daily(_pack(order, rows, as_json), now=NOW)
            assert replace(current, sha256=first.sha256) == first


@pytest.mark.parametrize(
    ("row", "field", "as_json", "label"),
    [
        (TS, "ah_amount", False, "第 3 行"),
        (BAO, "isST", False, "第 3 行"),
        (TS, "pct_chg", True, "第 2 条"),
        (CSV, "adjustment", False, "第 3 行"),
    ],
)
def test_column_width_always_precedes_value_checks_even_for_unused_columns(
    row, field, as_json, label
):
    keys = [field, *sorted(set(row) - {field})]
    bad = {**row, field: "a" * 65, "high": "bad"}
    with pytest.raises(DailyImportError, match=rf"^{label} · 字段过长或类型不符。$"):
        parse_daily(_pack(keys, [row, bad], as_json), now=NOW)
    invalid = {**row, "high": "bad"}
    with pytest.raises(DailyImportError, match=rf"^{label} · 价格"):
        parse_daily(_pack(keys, [row, invalid], as_json), now=NOW)


def test_new_table_can_change_optional_fields_and_session_cutoff():
    fields = list(CSV)
    raw = _pack(fields, [CSV], False)
    full = parse_daily(raw, now=NOW)
    assert full.rows[0].name == "测试"
    assert full.rows[0].pre_close_fen == 1000
    reduced = [
        f for f in reversed(fields) if f not in {"name", "pre_close", "adjustment", "amount_yuan"}
    ]
    subset = parse_daily(_pack(reduced, [CSV], False), now=NOW)
    assert subset.rows[0] == replace(full.rows[0], name=None, pre_close_fen=None, amount_fen=None)
    assert subset.adjustment == "unspecified"
    with pytest.raises(DailyImportError, match="第 2 行 · .*尚未收盘"):
        parse_daily(raw, now=NOW.replace(hour=14))
    assert parse_daily(raw, now=NOW) == full
