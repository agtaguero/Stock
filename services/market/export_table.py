"""Small, in-memory CSV and Tushare response reader shared by the desktop importers."""

import csv
import json
import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from datetime import date
from typing import Any

MAX_BYTES = 4 * 1024 * 1024
MAX_ROWS = 20_000
_MAX_LINE = 2048
_MAX_JSON_COLUMNS = 13
_SYMBOL = re.compile(r"([0-9]{6})\.(SH|SZ|BJ)", re.ASCII | re.I)


class TableError(ValueError):
    """Safe to show in the UI. Never interpolate fields, source errors or paths."""


def split_pair(data: bytes) -> tuple[bytes, bytes]:
    """The desktop sends one big-endian length, then both files without names."""
    size = int.from_bytes(data[:4], "big")
    if not 0 < size <= MAX_BYTES or not 0 < len(data) - 4 - size <= MAX_BYTES:
        raise TableError("请选择两份非空且各自不超过 4 MiB 的本机文件。")
    return data[4 : 4 + size], data[4 + size :]


def _lines(text: str) -> Iterator[str]:
    # Keep just the decoded string and one physical line. Do not use splitlines:
    # it splits valid CSV cell text at Unicode separators and vertical tabs.
    start = 0
    size = len(text)
    cr = "\r" in text
    while start < size:
        stop = start + _MAX_LINE + 1
        end = text.find("\n", start, stop)
        if cr:
            other = text.find("\r", start, end if end != -1 else stop)
            if other != -1:
                end = other + text.startswith("\n", other + 1)
        # An overlong final line must reach the same error as a long line
        # in the middle, without allocating the whole remainder first.
        stop = stop if end == -1 else end + 1
        yield text[start:stop]
        start = stop


def _csv_rows(text: str) -> Iterator[list[str]]:
    # One record per physical line. Bound line width *before* csv.reader can
    # construct a large list of empty fields or follow a multiline quote.
    for line_no, line in enumerate(_lines(text), 1):
        if len(line) > _MAX_LINE or line_no > MAX_ROWS + 1:
            raise TableError("CSV 每行最多 2,048 个字符，表头后最多 20,000 行。")
        if '"' in line:
            try:
                values = next(csv.reader([line], strict=True))
            except csv.Error:
                raise TableError(f"第 {line_no} 行的 CSV 引号或分隔符有误。") from None
        else:
            # Only the ordinary comma dialect without any quoting or escaping.
            # _lines already delimits one CR, LF or CRLF line, including empty lines.
            body = line.rstrip("\r\n")
            values = body.split(",") if body else []
        if not values:
            raise TableError(f"第 {line_no} 行为空，请删除空行。")
        yield [field.strip(" ") for field in values] if " " in line else values


def _object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise TableError("JSON 对象含重复字段，无法确定有效值。")
    return result


def _invalid_number(_: str) -> None:
    raise TableError("JSON 不支持无穷大或非数值。")


def _json_rows(text: str) -> tuple[list[str], list[list[object]]]:
    # Only the HTTP response envelope + data object, fields, items and one
    # array per data row are expected. Bound work even on arrays of tiny values.
    if (
        text.count("{") > 2
        or text.count("[") > MAX_ROWS + 2
        or text.count(",") > (MAX_ROWS + 1) * _MAX_JSON_COLUMNS + 16
    ):
        raise TableError("仅接受 20,000 行以内的 Tushare JSON 响应。")
    try:
        obj = json.loads(
            text, object_pairs_hook=_object, parse_float=str, parse_constant=_invalid_number
        )
    except TableError:
        raise
    except (ValueError, RecursionError):
        raise TableError("无法解析 JSON，请检查响应是否完整。") from None
    if (
        not isinstance(obj, dict)
        or type(obj.get("code")) is not int
        or obj["code"] != 0
        or not obj.keys() <= {"request_id", "code", "msg", "data"}
        or not isinstance(body := obj.get("data"), dict)
        or not body.keys() <= {"fields", "items", "has_more", "count"}
        or not isinstance(fields := body.get("fields"), list)
        or not isinstance(items := body.get("items"), list)
        or len(fields) > _MAX_JSON_COLUMNS
        or not all(type(f) is str for f in fields)
    ):
        raise TableError("缺少成功的 Tushare 响应及 fields、items。请勿导入请求或凭据。")
    if body.get("has_more", False) is not False:
        raise TableError("响应存在未读取的分页或分页状态无效，请改用完整导出。")
    return fields, items


def read_table(data: bytes) -> tuple[bool, list[str], Iterable[list[Any]]]:
    if not isinstance(data, bytes) or not data or len(data) > MAX_BYTES:
        raise TableError("请选择非空且不超过 4 MiB 的本地文件。")
    if b"\x00" in data:
        raise TableError("只支持文本 CSV 或 JSON，请检查文件编码。")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = data.decode("gb18030")
        except UnicodeDecodeError:
            raise TableError("请将文件另存为 UTF-8 或 GB18030 编码。") from None
    if text.lstrip().startswith(("[", "{")):
        fields, items = _json_rows(text)
        return True, fields, items
    rows = _csv_rows(text)
    fields = next(rows, [])
    return False, fields, rows


def csv_fields(fields: list[str], values: list[str]) -> dict[str, str]:
    """Fast path only for lists of strings produced by _csv_rows."""
    if len(values) != len(fields):
        raise TableError("列数与表头不一致。")
    if max(map(len, values), default=0) > 64:
        raise TableError("字段过长或类型不符。")
    return dict(zip(fields, values, strict=True))


def table_fields(fields: list[str], values: list[Any]) -> dict[str, str]:
    if not isinstance(values, list) or len(values) != len(fields):
        raise TableError("列数与表头不一致。")
    row: dict[str, str] = {}
    for key, value in zip(fields, values, strict=True):
        # CSV cells already are strings. Only JSON integers need conversion.
        if type(value) is str:
            text = value
        elif value is None:
            text = ""
        elif type(value) is int:
            text = str(value)
        else:
            raise TableError("字段过长或类型不符。")
        if len(text) > 64:
            raise TableError("字段过长或类型不符。")
        row[key] = text
    return row


_UNSUPPORTED = "代码不在所选市场支持的 A 股号段内，请检查市场或历史代码。"


@dataclass(frozen=True, slots=True)
class SymbolRange:
    symbol: str
    first: date = date.min
    last: date = date.max

    def on(self, day: date) -> str:
        if not self.first <= day <= self.last:
            raise TableError(_UNSUPPORTED)
        return self.symbol


def symbol_range(value: str) -> SymbolRange:
    if not (match := _SYMBOL.fullmatch(value)):
        raise TableError("证券代码须保留六位数字和交易所，不能使用演示标识。")
    code, market = match.groups()
    market = market.upper()
    symbol = f"{code}.{market}"
    if market == "SH" and code.startswith(("600", "601", "603", "605", "688")):
        return SymbolRange(symbol, date(1990, 12, 19))
    if market == "SZ" and (
        "000001" <= code <= "000999" or "001200" <= code <= "004999" or "300000" <= code <= "309799"
    ):
        return SymbolRange(symbol)
    if market == "BJ":
        # No inference or linking of the old and new Beijing stock codes.
        if code.startswith("920"):
            return SymbolRange(symbol, date(2024, 4, 22))
        if code.startswith(("430", "83", "87")):
            return SymbolRange(symbol, date(2021, 11, 15), date(2025, 10, 8))
    raise TableError(_UNSUPPORTED)


def dated_symbol(value: str, day: date) -> str:
    return symbol_range(value).on(day)
