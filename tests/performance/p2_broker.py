"""Contend on real SQLite commits with isolated, short-lived worker processes."""

import multiprocessing
import os
from datetime import datetime
from pathlib import Path

from services.market.p2_broker import Broker, Tenure, Work


def _worker(
    path: Path, barrier, at: datetime, leader: Tenure, work: Work | None, before_commit: bool
) -> None:
    with Broker(path) as broker:
        if before_commit:
            # A trigger interrupts the actual transaction after the reservation or
            # fanout has been written, but before the attempt can be returned.
            broker._db.create_function("interrupt_here", 0, lambda: os._exit(79))
            action = "UPDATE OF state ON cycles" if work else "INSERT ON targets"
            broker._db.execute(f"""CREATE TEMP TRIGGER cut AFTER {action}
                              BEGIN SELECT interrupt_here(); END""")
        barrier.wait(timeout=15)
        if work:
            won = broker.publish(leader, work, at)
        else:
            won = len(broker.dispatch(leader, at)) == 1
        os._exit(77 if won else 78)


def interrupt(
    path: Path,
    at: datetime,
    leader: Tenure,
    work: Work | None = None,
    *,
    before_commit: bool = False,
) -> None:
    ctx = multiprocessing.get_context("spawn")
    n = 1 if before_commit else 2
    ready = ctx.Barrier(n)
    children = [
        ctx.Process(target=_worker, args=(path, ready, at, leader, work, before_commit))
        for _ in range(n)
    ]
    try:
        for p in children:
            p.start()
        for p in children:
            p.join(25)
        if {p.exitcode for p in children} != ({79} if before_commit else {77, 78}):
            raise RuntimeError("未在预定的提交边界中断")
    finally:
        for p in children:
            if p.is_alive():
                p.terminate()
                p.join(5)
