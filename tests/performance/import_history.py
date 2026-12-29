"""Exercise 20,000-row local imports and read every point after reopening.

Run with python -m tests.performance.import_history. Only generated integer
prices on a throwaway database are used. Results contain timings and counts,
never rows, paths, preview tickets or source files.
"""

import argparse
import json
from contextlib import closing
from datetime import date, timedelta
from math import ceil
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter_ns

from packages.contracts.local import ImportCommit, LocalEdition
from services.foundation.storage import Store
from services.market.import_calendar import session_number
from services.market.local_history import LocalHistory, list_editions, series

_SYMBOLS = 80
_DAYS = 250
_TOTAL = _SYMBOLS * _DAYS
# A 240-point page starts at index 10. Revise the reference prices on both
# sides of the boundary and the final day, so both pages resolve predecessors.
_REVISED = {9, 10, _DAYS - 1}
_HEADER = "exchange,code,name,trade_date,open,high,low,close,volume_shares,amount_yuan,pre_close,adjustment\n"


def _dates() -> tuple[str, ...]:
    start = date(2024, 1, 1)
    days = tuple(
        d.isoformat() for n in range(400) if session_number(d := start + timedelta(days=n))
    )[:_DAYS]
    if len(days) != _DAYS or days[0] != "2024-01-02" or days[-1] != "2025-01-13":
        raise RuntimeError("生成的日历与固定样本不符")
    return days


def _money(fen: int) -> str:
    return f"{fen // 100}.{fen % 100:02}"


def _file(days: tuple[str, ...], version: int, *, partial=False, reverse=False) -> bytes:
    rows = []
    for index in range(_SYMBOLS):
        for j, day in enumerate(days):
            close = 5000 + 11 * index + j
            volume = 10000 + j + 3 * index
            prior = close + version - 2
            if partial and j not in _REVISED:
                prior -= 1
            rows.append(
                f"SZ,30{index:04d},样例{index},{day},{_money(close - 1)},{_money(close + 2)},"
                f"{_money(close - 2)},{_money(close)},{volume},{_money(close * volume)},"
                f"{_money(prior)},raw\n"
            )
    if reverse:
        rows.reverse()
    return (_HEADER + "".join(rows)).encode()


def _elapsed(started: int) -> float:
    return round((perf_counter_ns() - started) / 1e6, 3)


def _commit(history: LocalHistory, payload: bytes, version: int, *, partial=False) -> dict:
    start = perf_counter_ns()
    draft = history.preview(payload)
    preview_ms = _elapsed(start)
    summary = draft.summary
    expected = _SYMBOLS * len(_REVISED) if partial else _TOTAL
    if (
        not draft.ticket
        or summary.symbols != _SYMBOLS
        or summary.rows != _TOTAL
        or summary.added != (_TOTAL if version == 1 else 0)
        or summary.changed != (expected if version > 1 else 0)
        or summary.unchanged != _TOTAL - expected
    ):
        raise RuntimeError("预览统计与生成的数值不一致")
    command = ImportCommit(ticket=draft.ticket, fileSha=summary.fileSha)
    start = perf_counter_ns()
    committed = history.commit(command)
    commit_ms = _elapsed(start)
    if committed.id != version or committed.summary != summary:
        raise RuntimeError("保存的版本与预览不一致")
    return {
        "edition": version,
        "bytes": len(payload),
        "written": expected,
        "preview_ms": preview_ms,
        "commit_ms": commit_ms,
    }


def _read_all(store: Store, edition: LocalEdition, days: tuple[str, ...], *, partial=False) -> dict:
    # Compare against integer formulas, not the parser or another DB query.
    latencies = []
    read = previous = 0
    version = edition.id
    for index in range(_SYMBOLS):
        symbol = f"30{index:04d}.SZ"
        cursor = None
        stop = _DAYS
        while stop:
            start = perf_counter_ns()
            batch = series(store, version, query=symbol, symbol=symbol, before=cursor)
            batch.model_dump_json()
            latencies.append(_elapsed(start))
            first = max(0, stop - 240)
            if (
                batch.edition != edition
                or batch.symbol != symbol
                or batch.truncated
                or len(batch.choices) != 1
                or batch.choices[0].count != _DAYS
                or batch.more != (first > 0)
                or len(batch.points) != stop - first
            ):
                raise RuntimeError("分页或版本范围有误")
            for j, point in enumerate(batch.points, first):
                revision = version - int(partial and j not in _REVISED)
                close = 5000 + 11 * index + j
                volume = 10000 + j + 3 * index
                expected = {
                    "name": f"样例{index}",
                    "openFen": close - 1,
                    "highFen": close + 2,
                    "lowFen": close - 2,
                    "closeFen": close,
                    "volumeShares": volume,
                    "amountFen": close * volume,
                    "preCloseFen": close + revision - 2,
                }
                if (
                    point.symbol != symbol
                    or point.date != days[j]
                    or point.revision != revision
                    or point.model_dump(include=set(expected)) != expected
                ):
                    raise RuntimeError("回读时出现错位、精度损失或版本泄漏")
                if revision == version and version > 1:
                    expected["preCloseFen"] -= 1
                    if not point.previous or point.previous.model_dump() != expected:
                        raise RuntimeError("更正前的记录与上一版本不同")
                    previous += 1
                read += 1
            cursor = batch.points[0].date
            stop = first
    latencies.sort()
    return {
        "edition": version,
        "verified_points": read,
        "verified_predecessors": previous,
        "pages": len(latencies),
        "read_and_json_ms": {
            f"p{p}": latencies[ceil(len(latencies) * p / 100) - 1] for p in (50, 95, 99, 100)
        },
    }


def trial(full_editions: int = 2) -> dict:
    if not 2 <= full_editions <= 12:
        raise ValueError("请选择 2 至 12 次完整写入")
    days = _dates()
    last = full_editions + 1
    with TemporaryDirectory(prefix="stock-import-") as tmp:
        root = Path(tmp)
        with closing(Store(root, [])) as store:
            history = LocalHistory(store)
            try:
                writes = [_commit(history, _file(days, i), i) for i in range(1, full_editions + 1)]
                writes.append(_commit(history, _file(days, last, partial=True), last, partial=True))
                replay = _file(days, 1, reverse=True)
                start = perf_counter_ns()
                duplicate = history.preview(replay)
                repeat_ms = _elapsed(start)
                if duplicate.ticket or duplicate.existing != 1:
                    raise RuntimeError("重排的初版文件意外获得新的保存资格")
            finally:
                history.discard()
        with closing(Store(root, [])) as reopened:
            editions = list_editions(reopened)
            if [e.id for e in editions] != list(range(last, 0, -1)):
                raise RuntimeError("重开后版本清单不完整")
            with reopened.engine.connect() as db:
                count = db.exec_driver_sql("SELECT count(*) FROM daily_points").scalar_one()
                if count != sum(row["written"] for row in writes):
                    raise RuntimeError("增量存储出现重复或遗漏")
            reads = [
                _read_all(reopened, e, days, partial=e.id == last)
                for e in (editions[-1], editions[1], editions[0])
            ]
        return {
            "symbols": _SYMBOLS,
            "days_per_symbol": _DAYS,
            "stored_points": count,
            "reordered_original_preview_ms": repeat_ms,
            "writes": writes,
            "reads_after_reopen": reads,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--full-editions", type=int, default=2)
    args = parser.parse_args()
    print(json.dumps(trial(args.full_editions), indent=2))


if __name__ == "__main__":
    main()
