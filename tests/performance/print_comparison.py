"""Cross-check transcribed end-of-day figures. No remote calls or persisted quotes."""

import argparse
import json
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

from services.market.daily_changes import ReportedChanges
from services.market.export_table import (
    MAX_BYTES,
    MAX_ROWS,
    TableError,
    dated_symbol,
    read_table,
    table_fields,
)
from services.market.import_calendar import session_number
from services.market.imports import DailyBar, parse_daily
from services.market.instruments import SHANGHAI

_FIELDS = "published,trade_date,weekday,scope,ts_code,close,pct_chg".split(",")


def _date(value: str) -> date:
    try:
        day = date.fromisoformat(value)
        if day.isoformat() == value:
            return day
    except ValueError:
        pass
    raise TableError("刊发日与交易日都应写成 YYYY-MM-DD。")


@dataclass(frozen=True)
class Entry:
    record: int
    key: tuple[str, date]
    scope: str
    held: str | None
    close_fen: int
    change: str


def _hold(printed: date, day: date, weekdays: str, cutoff: date) -> str | None:
    # Never resolve ambiguities using nearest dates, weekdays alone or prices.
    if printed > cutoff:
        return "later_publication"
    if day > printed:
        return "before_session"
    if any(int(item) != day.isoweekday() for item in weekdays.split("/")):
        return "weekday_conflict"
    if session_number(day) is None:
        return "unknown_calendar"
    if not session_number(day):
        return "closed"
    return None


def _entries(data: bytes, cutoff: date) -> list[Entry]:
    is_json, fields, rows = read_table(data)
    if is_json or sorted(fields) != sorted(_FIELDS):
        raise TableError("旁证须使用规定的七列 CSV 表头，不接受额外字段。")
    entries = []
    for n, values in enumerate(rows, 1):
        if n > MAX_ROWS:
            raise TableError("旁证超过两万行，请分批核对。")
        try:
            row = table_fields(fields, values)
            printed, day = _date(row["published"]), _date(row["trade_date"])
            symbol = dated_symbol(row["ts_code"], day)
            weekdays = row["weekday"]
            if not re.fullmatch(r"[1-7](?:/[1-7])*", weekdays):
                raise TableError("按原文标星期一至日为 1 至 7，多处记载用 / 分隔。")
            if row["scope"] not in {"table", "context"}:
                raise TableError("日期出处须为 table 或 context。")
            match = re.fullmatch(r"([0-9]{1,12})(?:\.([0-9]{1,2}))?", row["close"])
            if not match:
                raise TableError("收盘价须为正数，单位元，最多两位小数。")
            close = int(match[1]) * 100 + int((match[2] or "0").ljust(2, "0"))
            if not close or not re.fullmatch(r"[+−-]?[0-9]{1,10}(?:\.[0-9]{1,2})?", row["pct_chg"]):
                raise TableError("收盘价须为正，涨跌幅以百分数填写，最多两位小数。")
        except TableError as error:
            raise TableError(f"旁证第 {n} 条。{error}") from None
        entries.append(
            Entry(
                n,
                (symbol, day),
                row["scope"],
                _hold(printed, day, weekdays, cutoff),
                close,
                row["pct_chg"],
            )
        )
    if not entries:
        raise TableError("没有旁证记录。")
    return entries


def _result(entry: Entry, bar: DailyBar | None, repeated: bool) -> str:
    if entry.held:
        return entry.held
    if repeated:
        return "multiple_entries"
    if bar is None:
        return "absent"
    same = bar.close_fen == entry.close_fen
    if bar.pre_close_fen is None:
        return "no_reference" if same else "close_mismatch_no_reference"
    differs = ReportedChanges().check(
        entry.record, {"pct_chg": entry.change}, bar.close_fen, bar.pre_close_fen
    )
    if not same:
        return "both_mismatch" if differs else "close_mismatch"
    return "change_mismatch" if differs else "matched"


def compare(daily: bytes, evidence: bytes, *, cutoff: date | None = None) -> dict:
    batch = parse_daily(daily)
    if batch.adjustment == "unspecified":
        raise TableError("请先确认日线采用未复权口径。")
    today = datetime.now(SHANGHAI).date()
    entries = _entries(evidence, min(cutoff or today, today))
    bars = {(bar.symbol, bar.trade_date): bar for bar in batch.rows}
    counts = Counter(item.key for item in entries if item.held is None)
    results = [
        {
            "record": item.record,
            "scope": item.scope,
            "status": _result(item, bars.get(item.key), counts[item.key] > 1),
        }
        for item in entries
    ]
    return {
        "daily_keys": len(bars),
        "daily_duplicates": batch.duplicates,
        "daily_reported_discrepancies": batch.discrepancy_count,
        "daily_warnings": len(batch.warnings),
        "evidence_rows": len(entries),
        "matched_table": sum(r["scope"] == "table" and r["status"] == "matched" for r in results),
        "matched_context": sum(
            r["scope"] == "context" and r["status"] == "matched" for r in results
        ),
        "records": results,
    }


def _read(path: Path) -> bytes:
    if not path.is_file():
        raise TableError("请选择普通文件。")
    with path.open("rb") as stream:
        return stream.read(MAX_BYTES + 1)


def main() -> None:
    parser = argparse.ArgumentParser(description="核对本地日线与已摘录的历史旁证")
    parser.add_argument("daily", type=Path)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--published-through", type=_date, help="只比较截至此日刊发的记录")
    args = parser.parse_args()
    try:
        result = compare(_read(args.daily), _read(args.evidence), cutoff=args.published_through)
    except OSError:
        parser.error("无法读取输入文件。")
    except TableError as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
