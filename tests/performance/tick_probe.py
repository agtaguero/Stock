"""Timestamp the real API's immutable-tape boundary in a test process only."""

import json
import sys
import time

from apps.server import api
from apps.server.__main__ import main
from apps.server.realtime import snapshot, tick


def timed_tick(*args, **kwargs):
    started = time.time_ns() // 1_000_000
    monotonic = time.perf_counter_ns()
    cpu = time.thread_time_ns()
    frame = tick(*args, **kwargs)
    thread_ms = (time.thread_time_ns() - cpu) / 1_000_000
    wall_ms = (time.perf_counter_ns() - monotonic) / 1_000_000
    finished = time.time_ns() // 1_000_000
    quote = next(q for q in snapshot(frame.delta.at).quotes if q.symbol == "DEMO01")
    print(
        "TIMING",
        json.dumps(
            {
                "at": frame.delta.at,
                "sequence": frame.delta.sequence,
                "price": quote.price,
                "thread_ms": thread_ms,
                "wall_ms": wall_ms,
                "started": started,
                "finished": finished,
            }
        ),
        file=sys.stderr,
        flush=True,
    )
    return frame


if __name__ == "__main__":
    api.tick = timed_tick
    main()
