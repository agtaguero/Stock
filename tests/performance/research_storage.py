"""Measure competing reservations on isolated P1 SQLite stores, with verified reopens.

No running service, live data or billable request is used. Each trial uses a fresh
simulated month so that the same three-yuan race is repeated without deleting history.
"""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import dataclass
from math import ceil
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from time import perf_counter_ns

from services.foundation.storage import Conflict, Store
from services.research import billing


@dataclass(frozen=True)
class Attempt:
    key: str
    won: bool
    acquire_ns: int
    total_ns: int


def summary(samples: list[int]) -> dict[str, float]:
    times = sorted(samples)
    return {
        f"p{p}_ms": round(times[ceil(p * len(times) / 100) - 1] / 1e6, 3) for p in (50, 95, 99, 100)
    }


def trial(root: Path, writers: int, rounds: int) -> dict:
    if not 1 <= writers <= 6 or not 1 <= rounds <= 1200:
        raise ValueError("仅在隔离数据库执行 1 至 6 路、1 至 1200 轮竞争")
    results: list[Attempt] = []
    with closing(Store(root, [])) as store, ThreadPoolExecutor(max_workers=writers) as pool:

        def compete(worker: int, round_id: int, month: str, ready: Barrier) -> Attempt:
            key = f"{round_id}-{worker}"
            now = month + "-01T09:30:00.000+08:00"
            ready.wait(timeout=10)
            begin = perf_counter_ns()
            with store.transaction() as db:
                acquired = perf_counter_ns()
                try:
                    billing.reserve(
                        db,
                        key,
                        "attempt-" + key,
                        round_id,
                        now,
                        cap=300,
                        maximum=200,
                        valid_until=month + "-01T09:31:00.000+08:00",
                        paid=True,
                    )
                    won = True
                except Conflict as blocked:
                    if "预算不足" not in str(blocked):
                        raise
                    won = False
            return Attempt(key, won, acquired - begin, perf_counter_ns() - begin)

        for i in range(rounds):
            month = f"{2027 + i // 12}-{1 + i % 12:02d}"
            at = month + "-01T09:30:01.000+08:00"
            ready = Barrier(writers)
            jobs = [pool.submit(compete, worker, i + 1, month, ready) for worker in range(writers)]
            batch = [f.result() for f in jobs]
            results.extend(batch)
            winners = [a.key for a in batch if a.won]
            if len(winners) != 1:
                raise RuntimeError("预留竞争结果不唯一")
            with store.transaction() as db:
                if billing.balance(db, month, 300).remainingFen != 100:
                    raise RuntimeError("可用余额与预留不符")
                billing.mark_sent(db, winners[0], at)
                if not billing.settle(db, winners[0], 120, at) or billing.settle(
                    db, winners[0], 120, at
                ):
                    raise RuntimeError("重复回执造成二次结算")
                balance = billing.balance(db, month, 300)
                if balance.remainingFen != 180 or balance.unresolved or balance.frozen:
                    raise RuntimeError("结算后余额、待核或冻结状态不符")
    with closing(Store(root, [])) as fresh, fresh.engine.connect() as db:
        count, total, months = db.exec_driver_sql(
            "SELECT COUNT(*),SUM(actualFen),COUNT(DISTINCT month) FROM research_charges WHERE stage='settled'"
        ).one()
        if (count, total, months) != (rounds, 120 * rounds, rounds):
            raise RuntimeError("重新打开数据库时丢失结算记录")
    return {
        "writers": writers,
        "rounds": rounds,
        "attempts": len(results),
        "wins": count,
        "declines": len(results) - count,
        "settled_fen_after_reopen": total,
        "connection_and_begin": summary([r.acquire_ns for r in results]),
        "through_commit": summary([r.total_ns for r in results]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=100)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="stock-storage-") as tmp:
        print(
            json.dumps([trial(Path(tmp) / str(n), n, args.rounds) for n in (1, 2, 4, 6)], indent=2)
        )


if __name__ == "__main__":
    main()
