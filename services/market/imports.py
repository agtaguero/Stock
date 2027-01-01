"""Read an untrusted local A-share daily export, without I/O or trading authority.

A parsed symbol identifies a dated file observation, not an exchange-verified
listing. The service must record its own commit time before making a revision
visible. Neither the session date nor a server timestamp from the file can
backdate visibility. No records here belong to the demo's historical store.
"""

import hashlib
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time
from functools import lru_cache
from time import sleep
from typing import Literal

from .daily_changes import DifferentValues, ReportedChanges
from .export_table import MAX_BYTES as MAX_BYTES
from .export_table import MAX_ROWS as MAX_ROWS
from .export_table import SymbolRange, csv_values, read_table, symbol_range, table_fields
from .export_table import TableError as DailyImportError
from .import_calendar import FIRST_YEAR, LAST_YEAR, session_number
from .instruments import SHANGHAI, local

_MAX_SAFE = (1 << 53) - 1  # Exact integer through the desktop JSON boundary.
type Format = Literal["csv", "tushare-csv", "tushare-json", "baostock-csv"]
type Adjustment = Literal["declared-raw", "daily-schema", "unspecified"]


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
class ChangeExample:
    record: int
    bar: DailyBar
    values: DifferentValues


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
    change_examples: tuple[ChangeExample, ...] = ()
    discrepancy_count: int = 0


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
_BAO_CODE = re.compile(r"(sh|sz)\.([0-9]{6})", re.ASCII | re.I)
_NAME = re.compile(r"[A-Za-z0-9\u3400-\u9fff*][A-Za-z0-9\u3400-\u9fff* .·（）()\-]{0,31}")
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


def _scaled(value: str, digits: int, label: str) -> int:
    # Do not pass price, volume or amount through a binary float, or silently
    # quantize sub-fen prices or fractional shares.
    if "." not in value:
        # isdecimal rejects the empty string. isascii excludes other scripts.
        if len(value) > 18 or not value.isascii() or not value.isdecimal():
            raise DailyImportError(f"{label}须为普通非负十进制数，不含分组符、指数或单位。")
        result = int(value) * 10**digits
    else:
        whole, _, fraction = value.partition(".")
        if (
            len(whole) > 18
            or len(fraction) > 12
            or not value.isascii()
            or not whole.isdecimal()
            or not fraction.isdecimal()
        ):
            raise DailyImportError(f"{label}须为普通非负十进制数，不含分组符、指数或单位。")
        if len(fraction) != digits:
            if fraction[digits:].strip("0"):
                raise DailyImportError(f"{label}无法精确换算为整数分或股，请检查单位和复权方式。")
            fraction = fraction[:digits].ljust(digits, "0")
        result = int(whole + fraction)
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


class _Columns:
    """Resolve a validated header once. Missing optional cells never alias column 0."""

    def __init__(self, fields: list[str], kind: Format):
        pos = {key: i for i, key in enumerate(fields)}
        bao = kind == "baostock-csv"
        ts = kind in ("tushare-csv", "tushare-json")
        self.day = pos["date" if bao else "trade_date"]
        self.code = pos["ts_code" if ts else "code"]
        self.exchange = pos.get("exchange")
        self.bao = (pos["adjustflag"], pos["tradestatus"]) if bao else None
        self.adjustment = pos.get("adjustment")
        self.name = pos.get("name")
        self.open = pos["open"]
        self.high = pos["high"]
        self.low = pos["low"]
        self.close = pos["close"]
        self.previous = pos.get("preclose" if bao else "pre_close")
        self.volume = pos["vol" if ts else "volume" if bao else "volume_shares"]
        self.volume_digits = 2 if ts else 0
        self.amount = pos.get("amount_yuan" if kind == "csv" else "amount")
        self.amount_digits = 5 if ts else 2
        self.changes = [(key, pos[key]) for key in ("change", "pct_chg", "pctChg") if key in pos]


def _bar(
    row: list[str],
    columns: _Columns,
    session: Callable[[str], date],
    price: Callable[[str, str], int],
    symbols: Callable[[str], SymbolRange],
) -> DailyBar:
    day = session(row[columns.day])
    halted = False
    if columns.bao is not None:
        flag, status = columns.bao
        match = _BAO_CODE.fullmatch(row[columns.code])
        if not match or row[flag] != "3" or row[status] not in ("0", "1"):
            raise DailyImportError("BaoStock 需要沪深代码、不复权标记 3 和交易状态 0 或 1。")
        symbol = symbols(f"{match[2]}.{match[1]}").on(day)
        halted = row[status] == "0"
    elif columns.exchange is None:
        symbol = symbols(row[columns.code]).on(day)
    else:
        symbol = symbols(f"{row[columns.code]}.{row[columns.exchange]}").on(day)
        if columns.adjustment is not None and row[columns.adjustment] not in ("raw", "不复权"):
            raise DailyImportError("复权列只接受 raw 或 不复权，请检查原始口径。")
    name = (row[columns.name] or None) if columns.name is not None else None
    if name and not _NAME.fullmatch(name):
        raise DailyImportError("名称须在 32 字以内，只能使用中英文、数字和常见证券简称符号。")

    op = price(row[columns.open], "价格")
    hi = price(row[columns.high], "价格")
    lo = price(row[columns.low], "价格")
    close = price(row[columns.close], "价格")
    previous = row[columns.previous] if columns.previous is not None else None
    pre_close = price(previous, "前收") if previous else None
    if not 0 < lo <= op <= hi or not lo <= close <= hi or pre_close == 0:
        raise DailyImportError("价格须为正，且开盘价和收盘价须在最低价与最高价之间。")
    volume = _scaled(row[columns.volume], columns.volume_digits, "成交量")
    raw_amount = row[columns.amount] if columns.amount is not None else None
    amount = _scaled(raw_amount, columns.amount_digits, "成交额") if raw_amount else None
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
    unknown = beijing = missing_amount = missing_previous = False
    gaps = changed_reference = skipped = 0
    for bar in rows:
        # Market and calendar warnings cover all rows. Missing amounts and
        # previous closes are only reported for actual trades.
        beijing = beijing or bar.symbol.endswith(".BJ")
        if bar.volume_shares:
            missing_amount = missing_amount or bar.amount_fen is None
            missing_previous = missing_previous or bar.pre_close_fen is None
        else:
            skipped += 1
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
    if beijing:
        warnings.append("北交所新旧代码分开显示，未建立历史映射。")
    active = tuple(bar for bar in rows if bar.volume_shares) if skipped else tuple(rows)
    if not active:
        raise DailyImportError("没有可用的成交日线，请检查文件是否为空或全部停牌。")
    if skipped:
        warnings.append(f"已跳过 {skipped} 条明确停牌记录，未生成零成交 K 线。")
    if missing_amount:
        warnings.append("部分行缺成交额，无法核对成交量单位。")
    if missing_previous:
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
    is_json, fields, records = read_table(data)
    kind = _header(fields, is_json=is_json)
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

    # A symbol's range may repeat, but eligibility still depends on each row's day.
    symbols = lru_cache(maxsize=512)(symbol_range)
    columns = _Columns(fields, kind)
    unique: dict[tuple[str, date], DailyBar] = {}
    reported = ReportedChanges() if columns.changes else None
    examples: list[ChangeExample] = []
    discrepancy_count = 0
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
            if is_json:
                # table_fields validates types and normalizes JSON in header order.
                row = list(table_fields(fields, values).values())
            else:
                row = csv_values(fields, values)
            bar = _bar(row, columns, session, price, symbols)
            if reported is not None and bar.volume_shares:
                changes = {key: row[i] for key, i in columns.changes}
                gap = reported.check(n, changes, bar.close_fen, bar.pre_close_fen)
                if gap is not None:
                    discrepancy_count += 1
                    if len(examples) < 6:
                        examples.append(ChangeExample(n, bar, gap))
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
    if reported is not None:
        warnings += reported.warnings()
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
        tuple((bar.symbol, bar.trade_date.isoformat()) for bar in ordered if not bar.volume_shares)
        if skipped
        else (),
        tuple(examples),
        discrepancy_count,
    )
