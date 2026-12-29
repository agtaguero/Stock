"""Synthetic export files only. The parser must work with no provider or credentials."""

import json
from datetime import date, datetime, timedelta
from hashlib import sha256

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from services.market.imports import MAX_BYTES, MAX_ROWS, DailyBar, DailyImportError, parse_daily
from services.market.instruments import SHANGHAI

NOW = datetime(2026, 12, 29, 16, tzinfo=SHANGHAI)
COLUMNS = "exchange,code,trade_date,open,high,low,close,volume_shares"
ROW = "SZ,000001,2026-12-29,10.10,10.40,9.89,10.22,12345"
TS = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount"
TS_ROW = "000001.SZ,20261229,10.10,10.40,9.89,10.22,10,0.22,2.2,123.45,124.68450"
BAO = (
    "date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,"
    "pctChg,peTTM,pbMRQ,psTTM,pcfNcfTTM,isST"
)
BAO_ROW = (
    "2026-12-29,sz.000001,10.10,10.40,9.89,10.22,10,12345,124684.5000,3,0.1,1,2.2,-1,-2,-3,-4,0"
)
SUSPENDED = "2026-12-28,sz.000001,10,10,10,10,10,0,0,3,,0,0,,,,,0"
BAR = DailyBar("000001.SZ", None, date(2026, 12, 29), 1010, 1040, 989, 1022, 12345, 12468450, 1000)


def _csv(*lines: str, encoding="utf-8") -> bytes:
    return ("\r\n".join(lines) + "\r\n").encode(encoding)


def _json(**attributes) -> bytes:
    row = ["000001.SZ", "20261229", 10.1, 10.4, 9.89, 10.22, 10, 0.22, 2.2, 123.45, 124.6845]
    body = {"fields": TS.split(","), "items": [row], "has_more": False, "count": -1}
    return json.dumps(
        {"request_id": "r", "code": 0, "msg": None, "data": body | attributes}
    ).encode()


@pytest.mark.parametrize(
    ("label", "data", "adjustment"),
    [
        (
            "csv",
            _csv(f"{COLUMNS},pre_close,amount_yuan,adjustment", f"{ROW},10,124684.50,raw"),
            "declared-raw",
        ),
        ("tushare-csv", _csv(TS, TS_ROW), "daily-schema"),
        ("tushare-json", _json(), "daily-schema"),
        ("baostock-csv", _csv(BAO, BAO_ROW), "declared-raw"),
    ],
)
def test_four_sources_same_prices_shares_and_fen(label, data, adjustment):
    batch = parse_daily(data, now=NOW)
    assert batch == parse_daily(data, format=label, now=NOW)
    assert batch.format == label and batch.adjustment == adjustment
    assert batch.received_at == batch.available_at == NOW
    assert batch.sha256 == sha256(data).hexdigest()
    assert batch.rows == (BAR,)
    assert batch.rows[0].exchange == "SZ" and batch.rows[0].code == "000001"
    assert batch.duplicates == batch.skipped_suspensions == 0
    with pytest.raises(DailyImportError, match="来源"):
        parse_daily(data, format="incorrect", now=NOW)


def test_reordered_fields_and_missing_amount_are_not_estimates():
    header = COLUMNS.split(",")[::-1]
    row = ROW.split(",")[::-1]
    batch = parse_daily(_csv(",".join(header), ",".join(row)), now=NOW)
    assert batch.adjustment == "unspecified"
    assert any("未声明" in w for w in batch.warnings)
    assert any("缺成交额" in w for w in batch.warnings)
    (bar,) = batch.rows
    assert bar.name is bar.pre_close_fen is bar.amount_fen is None
    assert bar.volume_shares == 12345


@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig", "gb18030"])
def test_names_and_exchanges_not_borrowed_across_symbols_or_dates(encoding):
    rows = [
        f"{ROW},,raw",
        "bj,920001,20261229,8,9,7,8,1,北地样股,不复权",
        "sh,600000,20261229,9,9,8,9,10,沪上样股-U,raw",
        "SZ,000001,20261228,9,11,8,10,1,*ST样股,raw",
    ]
    batch = parse_daily(
        _csv(f"{COLUMNS},name,adjustment", *rows, rows[0], encoding=encoding), now=NOW
    )
    assert [(r.symbol, r.name) for r in batch.rows] == [
        ("000001.SZ", "*ST样股"),
        ("000001.SZ", None),
        ("600000.SH", "沪上样股-U"),
        ("920001.BJ", "北地样股"),
    ]
    assert batch.duplicates == 1
    assert any("升序" in w for w in batch.warnings)


def test_duplicate_conflict_is_atomic_correction_gets_new_time():
    revised = ROW.replace("10.22", "10.23")
    with pytest.raises(DailyImportError, match="第 3 行.*不同记录"):
        parse_daily(_csv(COLUMNS, ROW, revised), now=NOW)
    earlier = parse_daily(_csv(COLUMNS, ROW), now=NOW)
    later = parse_daily(_csv(COLUMNS, revised), now=NOW + timedelta(days=1))
    assert earlier.sha256 != later.sha256 and earlier.available_at < later.available_at
    assert earlier.rows[0].close_fen == 1022 and later.rows[0].close_fen == 1023


def test_shanghai_clock_not_session_or_untrusted_provider_time():
    earlier = datetime.fromisoformat("2026-12-29T06:59:59+00:00")
    with pytest.raises(DailyImportError, match="未收盘"):
        parse_daily(_csv(COLUMNS, ROW), now=earlier)
    at_close = parse_daily(_csv(COLUMNS, ROW), now=earlier + timedelta(seconds=1))
    assert at_close.available_at.isoformat() == "2026-12-29T15:00:00+08:00"
    with pytest.raises(DailyImportError, match="时区"):
        parse_daily(_csv(COLUMNS, ROW), now=earlier.replace(tzinfo=None))
    with pytest.raises(DailyImportError, match="字段"):
        parse_daily(_csv(f"{COLUMNS},available_at", f"{ROW},2026-12-29T09:00:00+08:00"), now=NOW)


@pytest.mark.parametrize(
    "invalid",
    [
        "SH,000001",
        "SZ,600000",
        "SH,689001",
        "SZ,001006",
        "SZ,309999",
        "SZ,399001",
        "BJ,830001",
        "BJ,900001",
        "SH,510000",
        "SZ,1",
        "HK,000001",
        "SZ,DEMO04",
        "SZ,０００００１",
    ],
)
def test_instrument_is_not_a_bare_six_digit_number(invalid):
    with pytest.raises(DailyImportError):
        parse_daily(_csv(COLUMNS, ROW.replace("SZ,000001", invalid)), now=NOW)


def test_beijing_historical_codes_remain_separate():
    def row(day, code):
        return f"BJ,{code},{day},10,10,10,10,1"

    batch = parse_daily(
        _csv(COLUMNS, row("20250930", "830001"), row("20251009", "920001")), now=NOW
    )
    assert [r.symbol for r in batch.rows] == ["830001.BJ", "920001.BJ"]
    assert any("新旧代码" in w for w in batch.warnings)
    for invalid in (
        row("20241101", "880001"),
        row("20251009", "830001"),
        row("20240419", "920001"),
        row("20211112", "430001"),
    ):
        with pytest.raises(DailyImportError):
            parse_daily(_csv(COLUMNS, invalid), now=NOW)


@pytest.mark.parametrize(
    "day",
    [
        "20261230",
        "20261227",
        "20260101",
        "2025-01-30",
        "2026-02-29",
        "202612-29",
        "2026-W53-2",
        "99991231",
    ],
)
def test_invalid_day_or_unfinished_session(day):
    with pytest.raises(DailyImportError):
        parse_daily(_csv(COLUMNS, ROW.replace("2026-12-29", day)), now=NOW)


def test_suspension_is_checked_and_excluded_without_synthesizing_a_bar():
    batch = parse_daily(_csv(BAO, SUSPENDED, SUSPENDED, BAO_ROW), now=NOW)
    assert batch.rows == (BAR,) and batch.skipped_suspensions == batch.duplicates == 1
    with pytest.raises(DailyImportError, match="停牌"):
        parse_daily(_csv(BAO, SUSPENDED), now=NOW)
    for invalid in [
        SUSPENDED.replace(",0,0,3", ",1,0,3"),
        SUSPENDED.replace(",10,", ",11,", 1),
        SUSPENDED.replace(",3,,0,", ",3,,1,"),
        BAO_ROW.replace(",3,0.1,", ",2,0.1,"),
        BAO_ROW.replace(",3,0.1,", ",1,0.1,"),
        BAO_ROW.replace(",3,0.1,", ",,0.1,"),
    ]:
        with pytest.raises(DailyImportError):
            parse_daily(_csv(BAO, invalid, BAO_ROW), now=NOW)


def test_after_hours_are_not_summed_and_pre_close_is_not_forward_filled():
    earlier = TS_ROW.replace("20261229", "20261228")
    batch = parse_daily(
        _csv(f"{TS},ah_vol,ah_amount", f"{earlier},200,204.4", f"{TS_ROW},200,204.4"), now=NOW
    )
    assert batch.rows[1] == BAR and batch.rows[0].close_fen != BAR.pre_close_fen
    assert any("盘后" in w for w in batch.warnings)


@pytest.mark.parametrize(
    "bad",
    [
        _csv(COLUMNS, ROW.replace("10.10", "10.101")),
        _csv(COLUMNS, ROW.replace("10.10", "9.88")),
        _csv(COLUMNS, ROW.replace("10.22", "10.41")),
        _csv(COLUMNS, ROW.replace("10.22", "0")),
        _csv(COLUMNS, ROW.replace("12345", "12.3")),
        _csv(COLUMNS, ROW.replace("12345", str(2**53))),
        _csv(COLUMNS, ROW.replace("12345", "-20")),
        _csv(COLUMNS, ROW.replace("12345", "1e3")),
        _csv(COLUMNS, ROW.replace("12345", "0")),
        _csv(f"{COLUMNS},amount_yuan", f"{ROW},124684.001"),
        _csv(f"{COLUMNS},amount_yuan", f"{ROW},1246.84"),
        _csv(f"{COLUMNS},pre_close", f"{ROW},0"),
        _csv(f"{COLUMNS},adjustment", f"{ROW},qfq"),
        _csv(f"{COLUMNS},adjustment", f"{ROW},"),
        _csv(TS, TS_ROW.replace("123.45", "123.451")),
        _csv(TS, TS_ROW.replace("124.68450", "124.684501")),
        _csv(TS, TS_ROW.replace("123.45", "12345")),
        _csv(BAO, BAO_ROW.replace("124684.5000", "124.6845")),
        _json().replace(b"10.22", b"10.220000000000001"),
    ],
)
def test_reject_lossy_unit_and_price_errors(bad):
    with pytest.raises(DailyImportError):
        parse_daily(bad, now=NOW)


def test_untrusted_errors_do_not_echo_fields_or_secrets():
    for raw in [
        b'{"code":2002,"msg":"sensitive-text-here"}',
        b'{"code":0,"data":null,"token":"sensitive-text-here"}',
        _csv(f"{COLUMNS},sensitive-text-here", f"{ROW},1"),
        _csv(COLUMNS, ROW.replace("9.89", "sensitive-text-here")),
        _csv(f"{COLUMNS},name", f"{ROW},=sensitive-text-here"),
    ]:
        with pytest.raises(DailyImportError) as error:
            parse_daily(raw, now=NOW)
        assert "sensitive-text-here" not in str(error.value)


def test_structural_limits_precede_deduplication():
    raw = _csv(COLUMNS) + _csv(ROW) * MAX_ROWS
    result = parse_daily(raw, now=NOW)
    assert len(result.rows) == 1 and result.duplicates == MAX_ROWS - 1
    with pytest.raises(DailyImportError, match="20,000"):
        parse_daily(raw + _csv(ROW), now=NOW)
    with pytest.raises(DailyImportError, match="4 MiB"):
        parse_daily(b"x" * (MAX_BYTES + 1), now=NOW)


def test_malformed_or_ambiguous_files_never_yield_partial_rows():
    for bad in [
        b"",
        b"\xff",
        b"\x00",
        b"\xef\xbb\xbf",
        _csv(COLUMNS),
        _csv(COLUMNS, ROW, ""),
        _csv(COLUMNS, ROW, "," * 4096),
        _csv(COLUMNS, ROW, "bad"),
        _csv(COLUMNS, ROW, '"broken'),
        _csv(f"{COLUMNS},close", f"{ROW},10.22"),
        _csv(COLUMNS.replace("_shares", ""), ROW),
        _csv(f"{COLUMNS},name", f"{ROW},\u202e隐藏"),
        _csv(f"{COLUMNS},name", f"{ROW},<x>"),
        _json(fields=["ts_code"] * 11),
        _json(items=[None]),
        _json(items=[["not a row"]]),
        _json().replace(b"10.1", b"NaN"),
        _json().replace(b"10.1", b"true"),
        _json().replace(b'"code": 0', b'"code": 0,"code": 0'),
        _json().replace(b'"code": 0', b'"code": false'),
        _json(has_more=True),
        b"[" * 5000 + b"]" * 5000,
        b"[" * (MAX_ROWS + 3),
        b'{"code":0',
    ]:
        with pytest.raises(DailyImportError):
            parse_daily(bad, now=NOW)


@settings(max_examples=60)
@given(price=st.integers(1, 100_000), shares=st.integers(1, 10**9))
def test_tushare_to_integer_quotes_is_exact(price, shares):
    # Generate independent decimal text from integer ratios, including odd lots.
    amount = price * shares
    p = f"{price // 100}.{price % 100:02d}"
    vol = f"{shares // 100}.{shares % 100:02d}"
    money = f"{amount // 100000}.{amount % 100000:05d}"
    data = _csv(
        "ts_code,trade_date,open,high,low,close,vol,amount",
        f"600000.SH,20261229,{p},{p},{p},{p},{vol},{money}",
    )
    (row,) = parse_daily(data, now=NOW).rows
    assert (row.close_fen, row.volume_shares, row.amount_fen) == (price, shares, amount)


def test_batch_cache_never_shares_a_date_cutoff_or_confuses_price_volume_and_amount():
    data = _csv(
        COLUMNS + ",amount_yuan,adjustment",
        "SZ,000001,2026-12-29,1,2,1,2,2,2,raw",
        "SZ,000002,2026-12-29,1,2,1,2,2,2,raw",
    )
    for bar in parse_daily(data, now=NOW).rows:
        assert (bar.close_fen, bar.volume_shares, bar.amount_fen) == (200, 2, 200)
    with pytest.raises(DailyImportError, match="尚未收盘"):
        parse_daily(data, now=NOW.replace(hour=14))
    assert parse_daily(data, now=NOW).rows[0].close_fen == 200


def test_file_batch_boundary_does_not_skip_errors_or_conflicts():
    rows = [ROW.replace("000001", str(300000 + i)) for i in range(255)]
    for n in (128, 129, 255):
        with pytest.raises(DailyImportError, match=f"第 {n + 1} 行.*精确换算"):
            parse_daily(
                _csv(COLUMNS, *rows[: n - 1], rows[n - 1].replace("10.22", "10.221")), now=NOW
            )
        with pytest.raises(DailyImportError, match=f"第 {n + 1} 行.*不同记录"):
            parse_daily(_csv(COLUMNS, *rows[: n - 1], rows[0].replace("10.22", "10.23")), now=NOW)
