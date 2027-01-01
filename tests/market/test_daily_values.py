"""Check every unit independently of the production decimal converter."""

import re
from decimal import Decimal, localcontext
from itertools import product
from random import Random

import pytest

from services.market.imports import DailyImportError, _scaled, parse_daily
from tests.market.test_daily_columns import BAO, CSV, NOW, TS, _pack


def _numbers():
    wholes = [
        "",
        "00",
        "1",
        "9",
        "0" * 17 + "1",
        "0" * 19,
        "9" * 18,
        "9007199254740991",
        "9007199254740992",
    ]
    for whole in wholes:
        yield whole
        for fraction in (
            "",
            "0",
            "1",
            "010",
            "10",
            "001",
            "00000",
            "00001",
            "19" + "0" * 10,
            "0" * 11 + "1",
            "0" * 13,
        ):
            yield whole + "." + fraction
    yield from (
        " 10",
        "10 ",
        "1e2",
        ".01",
        "-4",
        "+1",
        "0x10",
        "1,100",
        "4_5",
        "１２.３４",
        "٣",
        "1.４",
        "９.4",
        "2.1.0",
        "4\n",
        "123\x00",
        "1²",
        "1.0²",
    )
    random = Random(7911)
    for _ in range(1800):
        a = str(random.randrange(10 ** random.randint(1, 19)))
        b = str(random.randrange(10 ** random.randint(1, 12)))
        yield a
        yield a + "." + b + "0" * random.randint(0, 4)


@pytest.mark.parametrize("digits", [0, 2, 5])
def test_exact_daily_units_before_and_after_scaling(digits: int):
    with localcontext() as context:
        context.prec = 48
        for s in _numbers():
            if not re.fullmatch(r"[0-9]{1,18}(?:\.[0-9]{1,12})?", s):
                reason = "测试列须为普通非负十进制数"
            else:
                scaled = Decimal(s).scaleb(digits)
                if scaled != int(scaled):
                    reason = "测试列无法精确换算"
                elif scaled > 2**53 - 1:
                    reason = "测试列超出可精确展示范围"
                else:
                    assert _scaled(s, digits, "测试列") == int(scaled)
                    continue
            with pytest.raises(DailyImportError, match=reason):
                _scaled(s, digits, "测试列")


def test_high_low_bounds_include_equal_prices_and_check_both_sides():
    for op, close in product(("9.88", "9.89", "10.20", "10.40", "10.41"), repeat=2):
        row = dict(CSV, open=op, close=close)
        data = _pack(list(row), [row], False)
        if op in {"9.88", "10.41"} or close in {"9.88", "10.41"}:
            with pytest.raises(DailyImportError, match="第 2 行 · 价格须为正"):
                parse_daily(data, now=NOW)
        else:
            (bar,) = parse_daily(data, now=NOW).rows
            assert (bar.open_fen, bar.close_fen) == (
                int(op.replace(".", "")),
                int(close.replace(".", "")),
            )


@pytest.mark.parametrize("row,key", [(CSV, "volume_shares"), (TS, "vol"), (BAO, "amount")])
def test_unit_errors_keep_line_number_and_field(row: dict[str, str], key: str):
    bad = {**row, key: "1.000001"}
    for use_json in (False, True) if row is TS else (False,):
        error = "第 2 条" if use_json else "第 3 行"
        field = "成交额" if key == "amount" else "成交量"
        with pytest.raises(DailyImportError, match=f"{error} · {field}无法精确换算"):
            parse_daily(_pack(list(row), [row, bad], use_json), now=NOW)


def test_suspended_only_missing_fields_are_excluded_from_daily_warnings():
    keys = [key for key in BAO if key != "pctChg"]
    suspended = dict(
        BAO,
        date="2026-12-28",
        open="10",
        high="10",
        low="10",
        close="10",
        volume="0",
        amount="",
        preclose="",
        tradestatus="0",
    )
    first = parse_daily(_pack(keys, [suspended, BAO], False), now=NOW)
    assert first.skipped_suspensions == 1
    assert first.suspended_keys == (("000001.SZ", "2026-12-28"),)
    assert not any("部分行缺" in warning for warning in first.warnings)
    second = parse_daily(
        _pack(keys, [suspended, dict(BAO, amount="", preclose="")], False), now=NOW
    )
    assert [warning for warning in second.warnings if "部分行缺" in warning] == [
        "部分行缺成交额，无法核对成交量单位。",
        "部分行缺前收，未用邻近收盘价补齐。",
    ]
    only = parse_daily(_pack(keys, [BAO], False), now=NOW)
    assert only.suspended_keys == () and only.skipped_suspensions == 0
