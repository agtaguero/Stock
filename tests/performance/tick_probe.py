"""Timestamp the real API's immutable-tape boundary in a test process only."""

import json
import sys
import time

from apps.server import api
from apps.server.__main__ import main
from apps.server.realtime import snapshot, tick


def timed_tick(*args, **kwargs):
    started = time.time_ns() // 1_000_000
    frame = tick(*args, **kwargs)
    finished = time.time_ns() // 1_000_000
    quote = next(q for q in snapshot(frame.delta.at).quotes if q.symbol == "DEMO01")
    print(
        "TIMING",
        json.dumps(
            {
                "at": frame.delta.at,
                "sequence": frame.delta.sequence,
                "price": quote.price,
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
