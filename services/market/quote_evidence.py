"""Offline quality check of an explicitly supplied market-only CSV on stdin.

Never import these rows as historical knowledge, authorise a downstream use,
or print symbols, timestamps from the file, prices, account fields or paths.
"""

import json
import re
import sys
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import date, datetime, time

from services.market.export_table import (
    MAX_BYTES,
    TableError,
    dated_symbol,
    read_table,
    table_fields,
)
from services.market.import_calendar import LAST_YEAR, session_number
from services.market.instruments import SHANGHAI, local

COLUMNS = (
    "source_id,symbol,trade_date,event_at,published_at,received_at,available_at,"
    "last_fen,pre_close_fen,status,adjustment"
)
_CLOCKS = ("event_at", "published_at", "received_at", "available_at")
_STAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|\+08:00)"
)


@dataclass(frozen=True, slots=True)
class QuoteAudit:
    file_received_at: datetime
    file_checked_at: datetime
    rows: int
    sources: int
    symbols: int
    complete_rows: int
    issues: tuple[tuple[str, int], ...]
    examples: tuple[tuple[int, tuple[str, ...]], ...]
    max_reported_delay_us: int | None


@dataclass(frozen=True, slots=True)
class _Observation:
    line: int
    stream: tuple[str, str]
    event: datetime | None
    available: datetime | None
    issues: tuple[str, ...]


def _stamp(value: str) -> datetime | None:
    if not value:
        return None
    if not _STAMP.fullmatch(value):
        raise TableError("时刻须含日期、秒和 +08:00 或 Z 时区")
    try:
        return local(datetime.fromisoformat(value))
    except (OverflowError, ValueError):
        raise TableError("无效的来源时刻") from None


def _regular_session(clock: time) -> bool:
    # An actual trade clock only. Opening/closing auctions have a single match;
    # neither indicative auction quotes nor after-hours trades are covered.
    return (
        clock in (time(9, 25), time(15))
        or time(9, 30) <= clock <= time(11, 30)
        or time(13) <= clock < time(14, 57)
    )


def _observation(line: int, row: dict[str, str], received: datetime) -> _Observation:
    source = row["source_id"]
    if not re.fullmatch(r"SRC[0-9]{2,4}", source):
        raise TableError("请使用 SRC 和两至四位数字标记来源")
    try:
        day = date.fromisoformat(row["trade_date"])
    except ValueError:
        raise TableError("交易日须为 YYYY-MM-DD") from None
    if day.isoformat() != row["trade_date"] or day > received.date() or session_number(day) == 0:
        raise TableError("交易日格式错误、属于未来或已知休市日")
    symbol = dated_symbol(row["symbol"], day)
    if symbol.endswith(".BJ"):
        raise TableError("本项核对仅覆盖沪深 A 股")
    issues = []
    if not 2025 <= day.year <= LAST_YEAR:
        issues.append("calendar_unverified")

    clocks = [_stamp(row[key]) for key in _CLOCKS]
    known = [stamp for stamp in clocks if stamp is not None]
    event, _, _, available = clocks
    if event and event.date() != day:
        raise TableError("事件转换为北京时间后与交易日不一致")
    if known and (known != sorted(known) or known[-1] > received or known[0].date() < day):
        raise TableError("来源时刻顺序矛盾或晚于本机接收时间")
    for key, stamp in zip(_CLOCKS, clocks, strict=True):
        if stamp is None:
            issues.append("missing_" + key)
    if event and not _regular_session(event.time()):
        issues.append("outside_regular_match")

    for field in ("last_fen", "pre_close_fen"):
        value = row[field]
        if not value:
            issues.append("missing_" + field)
        elif not re.fullmatch(r"[1-9][0-9]{0,15}", value) or int(value) >= 2**53:
            raise TableError("价格须为正整数分，缺失请留空")
    if row["status"] not in ("", "unknown", "trading", "halted"):
        raise TableError("个股状态字段无效")
    if row["status"] != "trading":
        issues.append("halted" if row["status"] == "halted" else "unknown_status")
    if row["adjustment"] not in ("", "unknown", "raw", "qfq", "hfq"):
        raise TableError("复权标记无效")
    if row["adjustment"] != "raw":
        issues.append("adjusted" if row["adjustment"] in ("qfq", "hfq") else "unknown_basis")
    return _Observation(line, (source, symbol), event, available, tuple(issues))


def inspect_quotes(data: bytes, *, now: datetime | None = None) -> QuoteAudit:
    """Count gaps without copying file-reported times into the local audit clock.

    'now' exists only for offline tests. An in-file available_at is an assertion
    about the originating collector, never proof that this program knew the event.
    """
    received = local(now) if now is not None else datetime.now(SHANGHAI)
    is_json, fields, records = read_table(data)
    if is_json or sorted(fields) != sorted(COLUMNS.split(",")):
        raise TableError("只接受行情核对模板的 CSV 列，请勿提交账户、凭据或委托信息。")
    rows = []
    events = Counter()
    availability = Counter()
    for line, values in enumerate(records, 2):
        try:
            row = _observation(line, table_fields(fields, values), received)
        except TableError as exc:
            raise TableError(f"第 {line} 行，{exc}。") from None
        rows.append(row)
        if row.event:
            events[row.stream, row.event] += 1
        if row.available:
            availability[row.stream, row.available] += 1
    if not rows:
        raise TableError("没有行情数据行。")

    counts = Counter()
    latest: dict[tuple[str, str], datetime] = {}
    examples: list[tuple[int, tuple[str, ...]]] = []
    complete = 0
    max_delay = None
    # Do not use input row order to resolve ties. Distinct sources and
    # securities can legitimately share timestamps.
    for row in sorted(rows, key=lambda r: r.available or received):
        reasons = list(row.issues)
        if row.event and events[row.stream, row.event] > 1:
            reasons.append("same_event_time")
        if row.available and availability[row.stream, row.available] > 1:
            reasons.append("same_available_time")
        if row.event and row.available:
            previous = latest.get(row.stream)
            if previous and row.event < previous and availability[row.stream, row.available] == 1:
                reasons.append("late_older_event")
            latest[row.stream] = max(previous or row.event, row.event)
        if reasons:
            counts.update(reasons)
            if len(examples) < 6:
                examples.append((row.line, tuple(reasons)))
        elif row.event and row.available:
            complete += 1
            elapsed = row.available - row.event
            delay = (elapsed.days * 86400 + elapsed.seconds) * 1_000_000 + elapsed.microseconds
            max_delay = max(max_delay or 0, delay)

    checked = received if now is not None else datetime.now(SHANGHAI)
    if checked < received:
        raise TableError("本机时间回退，请核对时钟。")
    return QuoteAudit(
        received,
        checked,
        len(rows),
        len({r.stream[0] for r in rows}),
        len({r.stream[1] for r in rows}),
        complete,
        tuple(sorted(counts.items())),
        tuple(examples),
        max_delay,
    )


def main() -> int:
    if len(sys.argv) != 1 or sys.stdin.isatty():
        print("请从标准输入读取纯行情 CSV。")
        return 2
    try:
        report = inspect_quotes(sys.stdin.buffer.read(MAX_BYTES + 1))
    except (OSError, TableError) as exc:
        print(str(exc) if isinstance(exc, TableError) else "读取本地行情失败。")
        return 2
    print(json.dumps({"scope": "offline-audit", **asdict(report)}, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
