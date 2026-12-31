"""One pilot family. Reuse stays visible after a rename, split or partial overlap.

The app gives this module a disposable in-memory database for each fictional
replay. Tests can reopen a private fixture database after the first disclosure.
No tables are installed in a user's database.
"""

import json
import sqlite3
from contextlib import closing
from dataclasses import asdict

from services.quant.pilot_study import (
    WINDOWS,
    Return,
    Window,
    evaluate,
    findings,
    require_fixture,
    snapshot,
    validate,
)


class AlreadySeen(ValueError):
    """An identical or overlapping interval was used by this family."""


def release(
    db: sqlite3.Connection, operation: str, version: str, windows: tuple[Window, ...]
) -> tuple[Return, tuple[Return, ...]]:
    """Write the claim and result atomically, then disclose only the committed result."""
    if not operation or not version or db.in_transaction:
        raise ValueError("缺少申请号、版本或独立事务")
    validate(windows)
    identity = snapshot(windows)
    with db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """CREATE TABLE IF NOT EXISTS pilot_result (
               operation TEXT PRIMARY KEY, version TEXT NOT NULL,
               snapshot TEXT NOT NULL, result TEXT NOT NULL)"""
        )
        db.execute(
            """CREATE TABLE IF NOT EXISTS pilot_scope (
               operation TEXT NOT NULL, symbol TEXT NOT NULL,
               start TEXT NOT NULL, end TEXT NOT NULL, PRIMARY KEY(operation, symbol, start))"""
        )
        previous = db.execute(
            "SELECT version, snapshot, result FROM pilot_result WHERE operation=?", (operation,)
        ).fetchone()
        if previous:
            if previous[:2] != (version, identity):
                raise ValueError("原申请号不能更改版本或输入")
            stored = json.loads(previous[2])
            return Return(**stored[0]), tuple(Return(**item) for item in stored[1:])
        for row in windows:
            # This DB has only one method family. A new requester, sample ID,
            # model or child version cannot create a fresh isolation boundary.
            symbol = row.signal.symbol
            start, end = row.signal.day.isoformat(), row.exit_day.isoformat()
            if db.execute(
                """SELECT 1 FROM pilot_scope WHERE symbol=? AND start<=? AND end>=? LIMIT 1""",
                (symbol, end, start),
            ).fetchone():
                raise AlreadySeen("同谱系已披露重叠区间，不再计作新留出")
            db.execute("INSERT INTO pilot_scope VALUES (?,?,?,?)", (operation, symbol, start, end))
        total, legs = evaluate(windows)
        stored = json.dumps([asdict(item) for item in (total, *legs)])
        db.execute(
            "INSERT INTO pilot_result VALUES (?,?,?,?)", (operation, version, identity, stored)
        )
    return total, legs


def historical_study() -> tuple[dict, int, bool]:
    """Replay a single independent comparison, retry, and prohibited child claim."""
    require_fixture(WINDOWS)
    with closing(sqlite3.connect(":memory:")) as db:
        total, legs = release(db, "report-1", "v1", WINDOWS)
        if release(db, "report-1", "v1", WINDOWS) != (total, legs):
            raise ValueError("重读未能重现首次封存结果")
        try:
            release(db, "copy-1", "v1-copy", WINDOWS)
        except AlreadySeen as seen:
            reason = str(seen)
        else:
            raise ValueError("相同区间被二次用作新留出")
        reads = db.execute("SELECT count(*) FROM pilot_result").fetchone()[0]

    result = findings(WINDOWS, total, legs)
    if not result["verified"] or total.excess >= 0:
        raise ValueError("独立复核不一致，暂停发布历史算例")
    result["lineage"] = [
        dict(
            version="v1",
            parent=None,
            status="failed",
            reason=f"扣费后落后基准 {-total.excess} 个基点",
        ),
        dict(version="v1-copy", parent="v1", status="blocked", reason=reason),
        dict(version="v2", parent="v1", status="waiting", reason="需另行冻结新规则和未见区间"),
    ]
    return result, reads, True
