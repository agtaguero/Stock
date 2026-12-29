"""Compare the fixed demo tick to a fresh reconstruction at every second.

No server is launched. Only the demo fixture and an empty, throwaway user store
are used. Output is timing statistics and counts, never any input or frame body.
"""

import argparse
import json
import statistics
import tempfile
import time
from functools import lru_cache
from pathlib import Path

from apps.server import realtime
from packages.contracts.schema import Snapshot
from services.foundation.storage import Store
from services.market import demo
from services.market.fixture import STOCKS
from services.market.instruments import DEMO_DAY, OPEN, hhmmss, replay_second


@lru_cache(maxsize=64)
def rebuild(at: str) -> Snapshot:
    """Reference path from before revision caching, same per-second cache size."""
    return Snapshot.model_validate(
        {
            "at": at,
            "date": DEMO_DAY.isoformat(),
            "dataset": realtime.DATASET,
            "sequence": replay_second(at) - OPEN,
            "quotes": demo.quotes(at),
            "indices": demo.indices(at),
            "discoveries": demo.discoveries(at),
            "portfolio": demo.portfolio(at),
        }
    )


def summary(ns: list[int]):
    samples = sorted(ns)
    return {
        "count": len(ns),
        "mean_us": round(statistics.mean(ns) / 1000, 2),
        "median_us": round(statistics.median(ns) / 1000, 2),
        "p95_us": round(samples[(len(ns) * 95 - 1) // 100] / 1000, 2),
        "max_us": round(samples[-1] / 1000, 2),
    }


def measure(store: Store, start: int, count: int):
    paths = {"rebuild": rebuild, "cached": realtime.snapshot}
    elapsed: dict[str, list[int]] = {name: [] for name in paths}
    try:
        first = hhmmss(OPEN + start)
        assert rebuild(first).model_dump_json() == realtime.snapshot(first).model_dump_json()
        for index in range(start, start + count):
            results = {}
            # Swap the order for every pair to share CPU drift between paths.
            for name in reversed(paths) if index % 2 else paths:
                realtime.snapshot = paths[name]
                now = time.thread_time_ns()
                frame = realtime.tick(index, store, "demo", ("DEMO01",))
                elapsed[name].append(time.thread_time_ns() - now)
                results[name] = (
                    realtime.snapshot(frame.delta.at).model_dump_json(),
                    frame.model_dump_json(),
                )
            assert results["rebuild"] == results["cached"], index
    finally:
        realtime.snapshot = paths["cached"]
    return {
        "start": first,
        "end": hhmmss(OPEN + start + count),
        "identical_snapshots": count + 1,
        "identical_frames": count,
        "tick_thread_cpu": {k: summary(v) for k, v in elapsed.items()},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--day", action="store_true", help="cover all 28,200 simulated seconds")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        db = Store(Path(temp), [stock.symbol for stock in STOCKS])
        interval = (0, realtime.LAST) if args.day else (replay_second("14:00:00") - OPEN, 3600)
        print(json.dumps(measure(db, *interval)))
