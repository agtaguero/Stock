"""P2.5 process failure lab, using only an empty private SQLite store and the B-SIX tape.

The two contenders run the actual P1.9 holdout transaction. The process that
commits first exits before its caller can receive a reply. A strict fixture-only
disclosure check represents the trusted boundary; it is not a network API.
"""

import json
import multiprocessing
import os
import sqlite3
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from services.market.instruments import next_session
from services.quant.pilot_holdout import AlreadySeen, release
from services.quant.pilot_study import (
    FROZEN_SNAPSHOT,
    WINDOWS,
    Return,
    findings,
    replicate,
    require_fixture,
)

# The process running the trusted calculation can see the sealed result.
# Parent and child have different recipients but exactly one method family.
ACTORS = {"parent": ("b-original", "v1"), "child": ("b-fork", "v1-fork")}
LOST_REPLY = 73
DUPLICATE = 74
INTERRUPTED = 75


def _ensure(ok: bool) -> None:
    if not ok:
        raise ValueError("留出登记与披露检查不一致")


def initialize(db: sqlite3.Connection) -> None:
    with db:
        db.execute("""CREATE TABLE recipients (
            actor TEXT PRIMARY KEY, operation TEXT UNIQUE, enabled INTEGER NOT NULL
        )""")
        db.executemany(
            "INSERT INTO recipients VALUES (?,?,1)",
            ((actor, pair[0]) for actor, pair in ACTORS.items()),
        )
        db.execute(
            """CREATE TABLE disclosures (
                operation TEXT PRIMARY KEY, actor TEXT NOT NULL, snapshot TEXT NOT NULL
            )"""
        )


def disclose(db: sqlite3.Connection, actor: str, operation: str):
    """Validate recipient and revocation even for a repeated receipt, without recomputing."""
    require_fixture(WINDOWS)
    if db.in_transaction:
        raise ValueError("需要独立事务")
    with db:
        db.execute("BEGIN IMMEDIATE")
        target = db.execute(
            "SELECT enabled FROM recipients WHERE actor=? AND operation=?", (actor, operation)
        ).fetchone()
        if target != (1,) or actor not in ACTORS or operation != ACTORS[actor][0]:
            raise PermissionError("本次没有结果读取权")
        version = ACTORS[actor][1]
        row = db.execute(
            "SELECT snapshot,result FROM pilot_result WHERE operation=? AND version=?",
            (operation, version),
        ).fetchone()
        if row is None or row[0] != FROZEN_SNAPSHOT:
            raise PermissionError("本次没有结果读取权")
        # Check the original sealed result and each leg under the same lock.
        # Never re-score it to repair a corrupt record or change the sample pool.
        committed = json.loads(row[1])
        _ensure(type(committed) is list and len(committed) == len(WINDOWS) + 1)
        _ensure(
            all(
                type(item) is dict
                and item.keys() == {"cost", "gross", "benchmark"}
                and all(type(v) is int for v in item.values())
                for item in committed
            )
        )
        total = Return(**committed[0])
        cases = tuple(Return(**item) for item in committed[1:])
        _ensure(total == replicate(WINDOWS))
        for window, case in zip(WINDOWS, cases, strict=True):
            _ensure(
                window.entry * case.gross == (window.exit - window.entry) * 10000
                and window.benchmark_entry * case.benchmark
                == (window.benchmark_exit - window.benchmark_entry) * 10000
                and case.cost == total.cost
            )
        db.execute("INSERT OR IGNORE INTO disclosures VALUES (?,?,?)", (operation, actor, row[0]))
        _ensure(
            db.execute(
                "SELECT actor, snapshot FROM disclosures WHERE operation=?", (operation,)
            ).fetchone()
            == (actor, FROZEN_SNAPSHOT)
        )
    return total, cases


def _contend(path: Path, actor: str, barrier, *, before: bool = False) -> None:
    """Test child only. Deliberately skip normal exit to exercise actual SQLite recovery."""
    with closing(sqlite3.connect(path, timeout=15)) as db:
        if before:

            def terminate_before_commit(statement: str) -> None:
                if statement.strip().upper() == "COMMIT":
                    os._exit(INTERRUPTED)

            db.set_trace_callback(terminate_before_commit)
        barrier.wait(timeout=30)
        try:
            release(db, *ACTORS[actor], WINDOWS)
        except AlreadySeen:
            os._exit(DUPLICATE)
        os._exit(LOST_REPLY)


def compete(path: Path, *, before: bool = False) -> dict[str, int | None]:
    ctx = multiprocessing.get_context("spawn")
    names = ["parent"] if before else list(ACTORS)
    barrier = ctx.Barrier(len(names))
    jobs = {}
    try:
        for name in names:
            job = ctx.Process(
                target=_contend, args=(path, name, barrier), kwargs={"before": before}
            )
            job.start()
            jobs[name] = job
        for job in jobs.values():
            job.join(timeout=45)
            if job.is_alive():
                raise TimeoutError("合成留出试验未完成")
        return {name: job.exitcode for name, job in jobs.items()}
    finally:
        for job in jobs.values():
            if job.is_alive():
                job.kill()
                job.join()
            job.close()


def exercise() -> dict[str, bool | int]:
    """No database or arguments may be supplied to this experiment."""
    require_fixture(WINDOWS)
    with TemporaryDirectory(prefix="gc-holdout-") as private:
        path = Path(private) / "holdout.sqlite3"
        with closing(sqlite3.connect(path)) as db:
            initialize(db)
        status = compete(path)
        _ensure(set(status.values()) == {DUPLICATE, LOST_REPLY})
        winner = next(actor for actor, code in status.items() if code == LOST_REPLY)
        other = next(actor for actor in ACTORS if actor != winner)
        operation, _ = ACTORS[winner]
        with closing(sqlite3.connect(path)) as db:
            _ensure(db.execute("PRAGMA quick_check").fetchall() == [("ok",)])
            _ensure(db.execute("SELECT COUNT(*) FROM disclosures").fetchone() == (0,))
            _ensure(db.execute("SELECT operation FROM pilot_result").fetchall() == [(operation,)])
            try:
                disclose(db, other, operation)
            except PermissionError:
                pass
            else:
                raise ValueError("另一团队不能接收失联的回执")
            recovered = disclose(db, winner, operation)
        with closing(sqlite3.connect(path)) as db:
            repeated = disclose(db, winner, operation)
            _ensure(repeated == recovered == release(db, *ACTORS[winner], WINDOWS))
            # Move just one signal forward while preserving the other five.
            # Renaming signals or shifting a partly used window cannot produce
            # new evidence for a derivative version.
            first = WINDOWS[0]
            shift = first.entry_day - first.signal.day
            moved = replace(
                first.signal,
                day=first.entry_day,
                published=first.signal.published + shift,
                received=first.signal.received + shift,
                available=first.signal.available + shift,
            )

            later = replace(
                first,
                key="S01-copy",
                signal=moved,
                entry_day=next_session(first.entry_day),
                exit_day=next_session(first.exit_day),
            )
            try:
                release(db, "partial", "copy", (later, *WINDOWS[1:]))
            except AlreadySeen:
                pass
            else:
                raise ValueError("部分重叠的申请不能成为全新留出")
            with db:
                db.execute("UPDATE recipients SET enabled=0 WHERE actor=?", (winner,))
            try:
                disclose(db, winner, operation)
            except PermissionError:
                pass
            else:
                raise ValueError("撤权后仍披露结果")
            claims = db.execute("SELECT COUNT(*) FROM pilot_result").fetchone()[0]
            _ensure(
                claims == 1 and db.execute("SELECT COUNT(*) FROM disclosures").fetchone() == (1,)
            )
            ranges = db.execute("SELECT operation,symbol,start,end FROM pilot_scope").fetchall()
            _ensure(
                len(ranges) == len(WINDOWS)
                and set(ranges)
                == {
                    (operation, w.signal.symbol, w.signal.day.isoformat(), w.exit_day.isoformat())
                    for w in WINDOWS
                }
            )
    totals, cases = recovered
    _ensure(replicate(WINDOWS) == totals)
    verified = findings(WINDOWS, totals, cases)
    _ensure(verified["verified"] and verified["status"] == "failed")
    return dict(
        requests=len(status),
        claims=claims,
        recovered=True,
        retryReused=True,
        overlapBlocked=True,
        revocationBlocked=True,
        observations=len(cases),
        grossBp=totals.gross,
        costBp=totals.cost,
        netBp=totals.net,
        benchmarkBp=totals.benchmark,
        orders=verified["orderCount"],
        externalRequests=0,
    )


if __name__ == "__main__":
    print(exercise())
