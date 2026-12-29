"""Immutable, local Parquet batches for confirmed observations and financial versions.

This module stages files, never the SQLite pointer. A new file is *not* public
until the caller commits its returned entry in the manifest transaction.
Readers must supply a committed entry, never glob a directory for the latest.
"""

import hashlib
import json
import os
import re
from collections.abc import Iterable, Mapping
from datetime import date, datetime, time
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

from .fixture import MAIN, STOCKS, Candle, combine, past_days, past_minutes, visible
from .fundamentals import REPORT_FIELDS, Report, backfill_example, quarterly
from .instruments import CLOSE, ENDS, SHANGHAI, STARTS, hhmmss, is_session, local, minute_gaps

type Record = Mapping[str, Any]
type Row = dict[str, Any]
_PRICE = ("open_fen", "high_fen", "low_fen", "close_fen")
_MEASURES = (*_PRICE, "volume_shares", "amount_fen")
_TIMES = ("published_at", "received_at", "available_at")
_FIELDS = ("instrument_id", "session_date", *_MEASURES, "revision", "quality", *_TIMES)
_END_BY_LABEL = {hhmmss(s): e for s, e in zip(STARTS, ENDS, strict=True)}
_DIRS = {"day": "daily", "minute": "minute", "financial": "financial"}
_MAX_INT = 2**63 - 1
_ID = re.compile("[a-f0-9]{64}")
_INSTRUMENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,95}")


def _columns(period: str) -> tuple[str, ...]:
    if period not in _DIRS:
        raise ValueError("历史批次仅支持日线、分钟线和财报")
    if period == "financial":
        return REPORT_FIELDS
    return _FIELDS if period == "day" else (*_FIELDS, "minute")


def _normalize(row: Record, columns: tuple[str, ...]) -> Row:
    if row.keys() != set(columns):
        raise ValueError("行情历史字段与清单格式不一致")
    if not isinstance(row["instrument_id"], str) or not _INSTRUMENT.fullmatch(row["instrument_id"]):
        raise ValueError("证券标识无效")
    if columns == REPORT_FIELDS:
        return Report.parse(row).record()
    raw_date = row["session_date"]
    if not isinstance(raw_date, str):
        raise ValueError("交易日必须为 ISO 日期")
    day = date.fromisoformat(raw_date)
    if day.isoformat() != raw_date or not is_session(day):
        raise ValueError("日期不是演示交易日")
    end = CLOSE
    if "minute" in row:
        if not isinstance(row["minute"], str) or row["minute"] not in _END_BY_LABEL:
            raise ValueError("分钟起始标签不属于交易时段")
        end = _END_BY_LABEL[row["minute"]]
    if not all(type(row[f]) is int and 0 < row[f] <= _MAX_INT for f in (*_MEASURES, "revision")):
        raise ValueError("价格、量、金额与版本号必须为正整数")
    op, hi, lo, close = (row[f] for f in _PRICE)
    shares, amount = row["volume_shares"], row["amount_fen"]
    if not lo <= min(op, close) <= max(op, close) <= hi or not lo * shares <= amount <= hi * shares:
        raise ValueError("历史开高低收、成交量和金额不匹配")
    if row["quality"] not in ("ok", "conflict", "stale", "unknown"):
        raise ValueError("批次缺少已知质量标记")
    if not all(isinstance(row[f], str) for f in _TIMES):
        raise ValueError("历史时点必须为带时区的 ISO 时间")
    published, received, available = (local(datetime.fromisoformat(row[f])) for f in _TIMES)
    if (
        published.date() < day
        or (
            published.date() == day
            and (published.hour * 3600 + published.minute * 60 + published.second) < end
        )
        or not published <= received <= available
    ):
        raise ValueError("未收齐的行情不可提前用于已确认的历史批次")
    result = {k: row[k] for k in columns}
    for key, val in zip(_TIMES, (published, received, available), strict=True):
        result[key] = val.isoformat()
    return result


def _key(row: Record) -> tuple[str, str, str, str, str, int]:
    if "report_date" in row:
        return (
            row["report_date"],
            "",
            row["instrument_id"],
            row["source"],
            row["field"],
            row["revision"],
        )
    return row["session_date"], row.get("minute", ""), row["instrument_id"], "", "", 0


def _label(row: Record) -> str:
    return " ".join(part for part in _key(row)[:2] if part)


def _canonical(rows: Iterable[Record], period: str) -> tuple[list[Row], str]:
    columns = _columns(period)
    records = sorted((_normalize(r, columns) for r in rows), key=_key)
    if not records:
        raise ValueError("空批次不能发布")
    # Hash the logical rows, independent of incoming order, machine paths,
    # compression and Parquet writer version.
    dataset = "report" if period == "financial" else "ohlcv"
    digest = hashlib.sha256(f"stock/{dataset}/1/{period}\n".encode())
    previous = None
    for row in records:
        if _key(row) == previous:
            raise ValueError("批内存在重复的记录主键")
        previous = _key(row)
        digest.update(json.dumps(row, separators=(",", ":")).encode() + b"\n")
    return records, digest.hexdigest()


def _relative(period: str, first: str, identifier: str) -> Path:
    _columns(period)
    if not isinstance(identifier, str) or not _ID.fullmatch(identifier):
        raise ValueError("未知历史内容标识")
    if not isinstance(first, str) or not re.fullmatch(
        r"\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?", first
    ):
        raise ValueError("历史起始范围不正确")
    return Path("market") / _DIRS[period] / first[:7] / f"{identifier}.parquet"


def _location(root: Path, entry: Record) -> Path:
    rel = _relative(entry["period"], entry["first"], entry["id"])
    file = root.resolve() / rel
    if rel.as_posix() != entry["path"] or file.resolve() != file:
        raise ValueError("清单指向了未授权的文件位置")
    return file


def _hash_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _load(path: Path, columns: tuple[str, ...]) -> list[Row]:
    import duckdb

    with duckdb.connect(
        ":memory:",
        config={
            "threads": 1,
            "autoinstall_known_extensions": False,
            "autoload_known_extensions": False,
        },
    ) as db:
        # No SQL interpolation, directory scans, hive columns or network readers.
        try:
            result = db.execute(
                "SELECT * FROM read_parquet(?, hive_partitioning=false)", [str(path)]
            )
        except duckdb.Error as exc:
            raise ValueError("无法读取历史文件") from exc
        if tuple(item[0] for item in result.description) != columns:
            raise ValueError("行情文件的列定义不正确")
        return [dict(zip(columns, row, strict=True)) for row in result.fetchall()]


def _fsync_directory(path: Path) -> None:
    directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def write_batch(root: Path, rows: Iterable[Record], *, period: str = "day") -> Row:
    """Return manifest metadata only after the full batch is durable and verified."""
    import polars as pl

    records, identifier = _canonical(rows, period)
    columns = _columns(period)
    first = _label(records[0])
    entry = dict(
        id=identifier,
        period=period,
        count=len(records),
        first=first,
        last=_label(records[-1]),
        path=_relative(period, first, identifier).as_posix(),
    )
    target = _location(root, entry)
    parent = target.parent
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not target.exists():
        # A crash before linking leaves no visible version. A retry after linking
        # verifies and reuses the orphan, even if the first caller lost its receipt.
        with NamedTemporaryFile(mode="wb", dir=parent, prefix=".pending-", suffix=".tmp") as stage:
            frame = pl.from_dicts(
                records,
                schema={
                    k: pl.Int64
                    if k in (*_MEASURES, "revision", "value_fen", "supersedes")
                    else pl.Boolean
                    if k == "verified_history"
                    else pl.String
                    for k in columns
                },
            )
            frame.write_parquet(stage, compression="zstd")
            stage.flush()
            os.fsync(stage.fileno())
            if _load(Path(stage.name), columns) != records:
                raise ValueError("暂存批次与原始记录不一致")
            try:
                os.link(stage.name, target)  # no replacement on competing retry
            except FileExistsError:
                pass
    # Make the link and newly created market/period/partition directories durable.
    for directory in (parent, parent.parent, parent.parent.parent, root):
        _fsync_directory(directory)
    if _load(target, columns) != records:
        raise ValueError("已有批次与本次内容不一致，拒绝覆盖")
    entry["sha256"] = _hash_file(target)
    return entry


def read_batch(root: Path, entry: Record) -> list[Row]:
    """Resolve one immutable manifest entry, checking both file and logical data."""
    try:
        path = _location(root, entry)
        if _hash_file(path) != entry["sha256"]:
            raise ValueError("历史文件校验失败")
        records, identifier = _canonical(_load(path, _columns(entry["period"])), entry["period"])
        if (
            identifier != entry["id"]
            or type(entry["count"]) is not int
            or len(records) != entry["count"]
            or _label(records[0]) != entry["first"]
            or _label(records[-1]) != entry["last"]
        ):
            raise ValueError("历史批次与已提交清单不一致")
    except (KeyError, TypeError) as exc:
        raise ValueError("历史清单不完整") from exc
    return records


def verify_batch(root: Path, entry: Record) -> None:
    read_batch(root, entry)


def _record(symbol: str, c: Candle, minute: bool) -> Row:
    label = hhmmss(c.second)
    end = _END_BY_LABEL[label] if minute else CLOSE
    stamp = f"{c.day}T{hhmmss(end)}+08:00"
    row = dict(
        instrument_id=symbol,
        session_date=str(c.day),
        open_fen=c.opening,
        high_fen=c.high,
        low_fen=c.low,
        close_fen=c.close,
        volume_shares=c.shares,
        amount_fen=c.amount,
        revision=1,
        quality="ok",
        published_at=stamp,
        received_at=stamp,
        available_at=stamp,
    )
    if minute:
        row["minute"] = label
    return row


def demo_batch(period: str = "day") -> list[Row]:
    """Frozen source for P0 replays. Include the prior 20 same-minute observations."""
    _columns(period)
    if period == "financial":
        rows = [report.record() for stock in STOCKS for report in quarterly(stock)]
        rows.extend(r.record() for r in backfill_example())
        return sorted(rows, key=_key)
    rows = []
    for s in STOCKS:
        if period == "day" and s.symbol == "DEMO02":
            continue
        today, _ = visible(s, CLOSE)
        history = past_days(s)
        n = 20 if s == MAIN else 4
        intraday = [past_minutes(s, c.day) for c in history[-n:]]
        if period == "day":
            daily = [
                *history[:-n],
                *(combine(d, complete=True) for d in intraday),
                combine(today, complete=True),
            ]
            rows.extend(_record(s.symbol, c, False) for c in daily)
        else:
            for series in (*intraday, today):
                closing = datetime.combine(series[0].day, time(15), SHANGHAI)
                gaps = minute_gaps((hhmmss(c.second) for c in series if c.complete), as_of=closing)
                if gaps:
                    raise ValueError(f"{s.symbol} 的整日回放缺少分钟 {gaps[0]}")
                rows.extend(_record(s.symbol, c, True) for c in series)
    return sorted(rows, key=_key)
