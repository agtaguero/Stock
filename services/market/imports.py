"""Read an untrusted local A-share daily export, without I/O or trading authority.

A parsed symbol identifies a dated file observation, not an exchange-verified
listing. The service must record its own commit time before making a revision
visible. Neither the session date nor a server timestamp from the file can
backdate visibility. No records here belong to the demo's historical store.
"""

import csv
import hashlib
import io
import json
import re
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from datetime import date, datetime, time
from functools import lru_cache
from time import sleep
from typing import Any, Literal

from .import_calendar import FIRST_YEAR, LAST_YEAR, session_number
from .instruments import SHANGHAI, local

MAX_BYTES = 4 * 1024 * 1024
MAX_ROWS = 20_000
_MAX_LINE = 2048
_MAX_SAFE = (1 << 53) - 1  # Exact integer through the desktop JSON boundary.
type Format = Literal["csv", "tushare-csv", "tushare-json", "baostock-csv"]
type Adjustment = Literal["declared-raw", "daily-schema", "unspecified"]


class DailyImportError(ValueError):
    """Safe to show in the UI. Never interpolate fields, source errors or paths."""


@dataclass(frozen=True, slots=True)
class DailyBar:
    symbol: str
    name: str | None
    trade_date: date
    open_fen: int
    high_fen: int
    low_fen: int
    close_fen: int
    volume_shares: int
    amount_fen: int | None
    pre_close_fen: int | None

    @property
    def code(self) -> str:
        return self.symbol[:6]

    @property
    def exchange(self) -> str:
        return self.symbol[7:]


@dataclass(frozen=True, slots=True)
class ParsedBatch:
    format: Format
    adjustment: Adjustment
    rows: tuple[DailyBar, ...]
    duplicates: int
    skipped_suspensions: int
    warnings: tuple[str, ...]
    sha256: str
    received_at: datetime
    available_at: datetime
    suspended_keys: tuple[tuple[str, str], ...] = ()


# Header sets are deliberately disjoint. In particular "volume" by itself says
# nothing about whether the numbers are shares or lots. Never infer units from
# magnitudes or from the file extension.
_OHLC = {"open", "high", "low", "close"}
_CSV = _OHLC | {"exchange", "code", "trade_date", "volume_shares"}
_TS = _OHLC | {"ts_code", "trade_date", "vol"}
_BAO = _OHLC | {"date", "code", "volume", "adjustflag", "tradestatus"}
_OPTIONAL_CSV = {"name", "pre_close", "amount_yuan", "adjustment"}
_OPTIONAL_TS = {"pre_close", "amount", "change", "pct_chg", "ah_vol", "ah_amount"}
_OPTIONAL_BAO = {
    "preclose",
    "amount",
    "turn",
    "pctChg",
    "peTTM",
    "pbMRQ",
    "psTTM",
    "pcfNcfTTM",
    "isST",
}
_MAX_COLUMNS = len(_BAO | _OPTIONAL_BAO)
_SYMBOL = re.compile(r"([0-9]{6})\.(SH|SZ|BJ)", re.ASCII | re.I)
_BAO_CODE = re.compile(r"(sh|sz)\.([0-9]{6})", re.ASCII | re.I)
_NAME = re.compile(r"[A-Za-z0-9\u3400-\u9fff*][A-Za-z0-9\u3400-\u9fff* .·（）()\-]{0,31}")
_NUMBER = re.compile(r"[0-9]{1,18}(?:\.[0-9]{1,12})?")
_DATE = re.compile(r"[0-9]{4}(?:-[0-9]{2}-[0-9]{2}|[0-9]{4})")


def _header(fields: list[str], *, is_json: bool) -> Format:
    keys = set(fields)
    if len(keys) != len(fields) or "" in keys:
        raise DailyImportError("表头有重复列或空列，请保留一份完整的字段名。")
    if _TS <= keys <= _TS | _OPTIONAL_TS:
        return "tushare-json" if is_json else "tushare-csv"
    if not is_json:
        if _CSV <= keys <= _CSV | _OPTIONAL_CSV:
            return "csv"
        if _BAO <= keys <= _BAO | _OPTIONAL_BAO:
            return "baostock-csv"
    raise DailyImportError(
        "字段不符合日线模板。请核对代码、日期、成交量单位和复权列，删除行索引及其他额外列。"
    )


def _csv_rows(text: str) -> Iterator[list[str]]:
    # One record per physical line. Bound line width *before* csv.reader can
    # construct a large list of empty fields or follow a multiline quote.
    for line_no, line in enumerate(io.StringIO(text, newline=""), 1):
        if len(line) > _MAX_LINE or line_no > MAX_ROWS + 1:
            raise DailyImportError("CSV 每行最多 2,048 个字符，表头后最多 20,000 行。")
        try:
            values = next(csv.reader([line], strict=True))
        except csv.Error:
            raise DailyImportError(f"第 {line_no} 行的 CSV 引号或分隔符有误。") from None
        if not values:
            raise DailyImportError(f"第 {line_no} 行为空，请删除空行。")
        yield [field.strip(" ") for field in values]


def _object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise DailyImportError("JSON 对象含重复字段，无法确定有效值。")
    return result


def _invalid_number(_: str) -> None:
    raise DailyImportError("JSON 不支持无穷大或非数值。")


def _json_rows(text: str) -> tuple[list[str], list[list[object]]]:
    # Only the HTTP response envelope + data object, fields, items and one
    # array per data row are expected. Bound work even on arrays of tiny values.
    if (
        text.count("{") > 2
        or text.count("[") > MAX_ROWS + 2
        or text.count(",") > (MAX_ROWS + 1) * len(_TS | _OPTIONAL_TS) + 16
    ):
        raise DailyImportError("仅接受 20,000 行以内的 Tushare 日线 JSON 响应。")
    try:
        obj = json.loads(
            text, object_pairs_hook=_object, parse_float=str, parse_constant=_invalid_number
        )
    except DailyImportError:
        raise
    except (ValueError, RecursionError):
        raise DailyImportError("无法解析 JSON，请检查响应是否完整。") from None
    if (
        not isinstance(obj, dict)
        or type(obj.get("code")) is not int
        or obj["code"] != 0
        or not obj.keys() <= {"request_id", "code", "msg", "data"}
        or not isinstance(body := obj.get("data"), dict)
        or not body.keys() <= {"fields", "items", "has_more", "count"}
        or not isinstance(fields := body.get("fields"), list)
        or not isinstance(items := body.get("items"), list)
        or len(fields) > _MAX_COLUMNS
        or not all(type(f) is str for f in fields)
    ):
        raise DailyImportError("缺少成功的 Tushare 响应及 fields、items。请勿导入请求或凭据。")
    if body.get("has_more", False) is not False:
        raise DailyImportError("响应存在未读取的分页或分页状态无效，请改用完整日线导出。")
    return fields, items


def _read(data: bytes) -> tuple[Format, list[str], Iterable[list[Any]]]:
    if not isinstance(data, bytes) or not data or len(data) > MAX_BYTES:
        raise DailyImportError("请选择非空且不超过 4 MiB 的本地日线文件。")
    if b"\x00" in data:
        raise DailyImportError("只支持文本 CSV 或 JSON，请检查文件编码。")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = data.decode("gb18030")
        except UnicodeDecodeError:
            raise DailyImportError("请将文件另存为 UTF-8 或 GB18030 编码。") from None
    if text.lstrip().startswith(("[", "{")):
        fields, items = _json_rows(text)
        return _header(fields, is_json=True), fields, items
    rows = _csv_rows(text)
    fields = next(rows, [])
    return _header(fields, is_json=False), fields, rows


def _fields(fields: list[str], values: list[Any]) -> dict[str, str]:
    if not isinstance(values, list) or len(values) != len(fields):
        raise DailyImportError("列数与表头不一致。")
    row: dict[str, str] = {}
    for key, value in zip(fields, values, strict=True):
        if value is None:
            value = ""
        if type(value) not in (str, int) or len(str(value)) > 64:
            raise DailyImportError("字段过长或类型不符。")
        row[key] = str(value)
    return row


def _scaled(value: str, digits: int, label: str) -> int:
    # Do not pass price, volume or amount through a binary float, or silently
    # quantize sub-fen prices or fractional shares.
    if not _NUMBER.fullmatch(value):
        raise DailyImportError(f"{label}须为普通非负十进制数，不含分组符、指数或单位。")
    whole, _, fraction = value.partition(".")
    if fraction[digits:].strip("0"):
        raise DailyImportError(f"{label}无法精确换算为整数分或股，请检查单位和复权方式。")
    result = int(whole + fraction[:digits].ljust(digits, "0"))
    if result > _MAX_SAFE:
        raise DailyImportError(f"{label}超出可精确展示范围。")
    return result


def _session(value: str, now: datetime) -> date:
    try:
        if not _DATE.fullmatch(value):
            raise ValueError
        day = date.fromisoformat(value)
    except ValueError:
        raise DailyImportError("交易日须为有效的 YYYY-MM-DD 或 YYYYMMDD。") from None
    if day < date(1990, 12, 1) or day > now.date() or (day == now.date() and now.time() < time(15)):
        raise DailyImportError("日期超出历史范围或该日尚未收盘。")
    if session_number(day) == 0:
        raise DailyImportError("交易日落在周末或已知休市日。")
    return day


def _symbol(value: str, day: date) -> str:
    if not (match := _SYMBOL.fullmatch(value)):
        raise DailyImportError("证券代码须保留六位数字和交易所，不能使用演示标识。")
    code, market = match.groups()
    market = market.upper()
    valid = False
    if market == "SH":
        valid = day >= date(1990, 12, 19) and code.startswith(("600", "601", "603", "605", "688"))
    elif market == "SZ":
        valid = (
            "000001" <= code <= "000999"
            or "001200" <= code <= "004999"
            or "300000" <= code <= "309799"
        )
    elif market == "BJ":
        # No inference or linking of the old and new Beijing stock codes.
        valid = (code.startswith("920") and day >= date(2024, 4, 22)) or (
            code.startswith(("430", "83", "87")) and date(2021, 11, 15) <= day < date(2025, 10, 9)
        )
    if not valid:
        raise DailyImportError("代码不在所选市场支持的 A 股号段内，请检查市场或历史代码。")
    return f"{code}.{market}"


def _bar(
    row: dict[str, str],
    kind: Format,
    session: Callable[[str], date],
    price: Callable[[str, str], int],
) -> DailyBar:
    bao = kind == "baostock-csv"
    ts = kind in ("tushare-csv", "tushare-json")
    day = session(row["date" if bao else "trade_date"])
    halted = False
    if bao:
        match = _BAO_CODE.fullmatch(row["code"])
        if not match or row["adjustflag"] != "3" or row["tradestatus"] not in ("0", "1"):
            raise DailyImportError("BaoStock 需要沪深代码、不复权标记 3 和交易状态 0 或 1。")
        symbol = _symbol(f"{match[2]}.{match[1]}", day)
        halted = row["tradestatus"] == "0"
    elif ts:
        symbol = _symbol(row["ts_code"], day)
    else:
        symbol = _symbol(f"{row['code']}.{row['exchange']}", day)
        if row.get("adjustment", "raw") not in ("raw", "不复权"):
            raise DailyImportError("复权列只接受 raw 或 不复权，请检查原始口径。")
    name = row.get("name") or None
    if name and not _NAME.fullmatch(name):
        raise DailyImportError("名称须在 32 字以内，只能使用中英文、数字和常见证券简称符号。")

    op, hi, lo, close = (price(row[k], "价格") for k in ("open", "high", "low", "close"))
    previous = row.get("preclose" if bao else "pre_close")
    pre_close = price(previous, "前收") if previous else None
    if not 0 < lo <= min(op, close) <= max(op, close) <= hi or pre_close == 0:
        raise DailyImportError("价格须为正，且开盘价和收盘价须在最低价与最高价之间。")
    volume = _scaled(
        row["vol" if ts else "volume" if bao else "volume_shares"], 2 if ts else 0, "成交量"
    )
    raw_amount = row.get("amount_yuan" if kind == "csv" else "amount")
    amount = _scaled(raw_amount, 5 if ts else 2, "成交额") if raw_amount else None
    if halted:
        if volume or amount or lo != hi or (pre_close is not None and pre_close != close):
            raise DailyImportError("停牌标记与量价或前收矛盾。")
    elif not volume or amount == 0:
        raise DailyImportError("成交量和已填成交额须为正，缺失不能用零代替。")
    if amount is not None and not lo * volume <= amount <= hi * volume:
        raise DailyImportError("成交额超出日内量价范围，请核对成交量和成交额单位。")
    return DailyBar(symbol, name, day, op, hi, lo, close, volume, amount, pre_close)


def _summarize(
    rows: list[DailyBar], adjustment: Adjustment, fields: list[str], resorted: bool
) -> tuple[tuple[DailyBar, ...], int, tuple[str, ...]]:
    warnings: list[str] = []
    if adjustment == "unspecified":
        warnings.append("文件未声明复权口径，仅按原值预览。")
    if "ah_vol" in fields or "ah_amount" in fields:
        warnings.append("仅使用 Tushare 常规日线，未合入盘后固定价格交易量额。")
    if resorted:
        warnings.append("已按证券代码和交易日升序排列。")
    # Count gaps between observed dates of the *same* symbol. A row marked
    # suspended explains its own date but must not become a synthetic candle.
    previous: DailyBar | None = None
    previous_day: int | None = None
    unknown = False
    gaps = changed_reference = 0
    for bar in rows:
        day = session_number(bar.trade_date)
        if day is None:
            unknown = True
        elif previous is not None and previous_day is not None and previous.symbol == bar.symbol:
            gaps += day - previous_day - 1
            if day == previous_day + 1 and bar.pre_close_fen not in (None, previous.close_fen):
                changed_reference += 1
        previous, previous_day = bar, day
    if unknown:
        warnings.append(f"{FIRST_YEAR} 至 {LAST_YEAR} 年以外仅检查周末，节假日与缺口待核。")
    if gaps:
        warnings.append(f"按标的合计缺 {gaps} 个交易日，可能含停牌，未补值。")
    if changed_reference:
        warnings.append(f"{changed_reference} 条前收不同于上一日收盘，保留文件值，除权等原因待核。")
    if any(bar.exchange == "BJ" for bar in rows):
        warnings.append("北交所新旧代码分开显示，未建立历史映射。")
    active = tuple(bar for bar in rows if bar.volume_shares)
    skipped = len(rows) - len(active)
    if not active:
        raise DailyImportError("没有可用的成交日线，请检查文件是否为空或全部停牌。")
    if skipped:
        warnings.append(f"已跳过 {skipped} 条明确停牌记录，未生成零成交 K 线。")
    if any(bar.amount_fen is None for bar in active):
        warnings.append("部分行缺成交额，无法核对成交量单位。")
    if any(bar.pre_close_fen is None for bar in active):
        warnings.append("部分行缺前收，未用邻近收盘价补齐。")
    return active, skipped, tuple(warnings)


def parse_daily(data: bytes, *, format: str = "auto", now: datetime | None = None) -> ParsedBatch:
    """Parse one complete export, or raise a sanitized DailyImportError.

    'now' is for deterministic service tests only. Untrusted clients must not
    supply it. Identical observations are idempotent. Distinct versions of one
    key belong in separate committed batches and must never overwrite in-place.
    """
    try:
        received = local(now) if now is not None else datetime.now(SHANGHAI)
    except (ValueError, OverflowError):
        raise DailyImportError("校验需要带时区的本地接收时间。") from None
    kind, fields, records = _read(data)
    if format not in ("auto", kind):
        raise DailyImportError("文件实际格式与指定的来源不一致。")
    adjustment: Adjustment = "unspecified"
    if kind.startswith("tushare"):
        adjustment = "daily-schema"
    elif kind == "baostock-csv" or "adjustment" in fields:
        adjustment = "declared-raw"

    # Keep validated dates and prices strictly local to a single upload.
    # A new file can have a different cutoff. Never reuse a prior session
    # decision or mix prices with fields in shares, lots or thousands of yuan.
    @lru_cache(maxsize=512)
    def session(value: str) -> date:
        return _session(value, received)

    @lru_cache(maxsize=2048)
    def price(value: str, label: str) -> int:
        return _scaled(value, 2, label)

    unique: dict[tuple[str, date], DailyBar] = {}
    previous = None
    resorted = False
    duplicates = 0
    for n, values in enumerate(records, 1):
        if n > MAX_ROWS:
            raise DailyImportError("每个文件最多 20,000 条数据，去重前计数。")
        try:
            # Hand the GIL back periodically during CPU-heavy previews so
            # a concurrent quote can wake, validate and reach the websocket.
            if n % 128 == 0:
                sleep(0)
            bar = _bar(_fields(fields, values), kind, session, price)
            key = bar.symbol, bar.trade_date
            if key in unique:
                if unique[key] != bar:
                    raise DailyImportError("同一证券同日存在不同记录，请分批核对更正。")
                duplicates += 1
                continue
            if previous is not None and previous > key:
                resorted = True
            previous = key
            unique[key] = bar
        except DailyImportError as exc:
            prefix = f"第 {n} 条" if kind == "tushare-json" else f"第 {n + 1} 行"
            raise DailyImportError(f"{prefix} · {exc}") from None

    ordered = [unique[key] for key in sorted(unique)] if resorted else list(unique.values())
    rows, skipped, warnings = _summarize(ordered, adjustment, fields, resorted)
    digest = hashlib.sha256(data).hexdigest()
    available = received if now is not None else datetime.now(SHANGHAI)
    if available < received:
        raise DailyImportError("校验期间系统时钟倒退，请核对本机时间。")
    return ParsedBatch(
        kind,
        adjustment,
        rows,
        duplicates,
        skipped,
        warnings,
        digest,
        received,
        available,
        tuple((bar.symbol, bar.trade_date.isoformat()) for bar in ordered if not bar.volume_shares),
    )
