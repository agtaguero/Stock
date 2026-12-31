"""A disposable 20-session rehearsal, one durable step at a time.

Only synthetic inputs. No path into the app's personal database or a real
transport. Timestamps are supplied by the test clock. At most one scheduler can
advance the next step. Other callers learn only its committed ordinal.
"""

import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from typing import Self

from services.market.instruments import local
from services.research.p2_committee import (
    SESSIONS,
    STAGES,
    Filing,
    Stage,
    _review,
    clock,
    filing_fixture,
    next_review,
    reason,
    visible,
)

_APP_ID = 0x50434D31
_TABLE = "sample_committee"
_ID = "B-SIX/recheck-1"


def _index(day: int, stage: Stage) -> int:
    clock(day, stage)
    return (day - 1) * len(STAGES) + STAGES.index(stage) + 1


def _stamp(instant: datetime) -> str:
    return local(instant).isoformat(timespec="microseconds")


class Month:
    """Local coordinator. Agents receive no database handle or write access."""

    def __init__(self, folder: Path, filings: tuple[Filing, ...] | None = None):
        self._feed = filing_fixture() if filings is None else filings
        path = folder / "synthetic-committee-v1.sqlite"
        if path.is_symlink():
            raise ValueError("需要隔离的临时目录")
        self._db = sqlite3.connect(path, timeout=8)
        try:
            with self._db as db:
                db.execute("BEGIN IMMEDIATE")
                kind = db.execute("PRAGMA application_id").fetchone()[0]
                tables = db.execute("SELECT name FROM sqlite_schema WHERE type='table'").fetchall()
                if not kind and not tables:
                    db.execute(f"PRAGMA application_id={_APP_ID}")
                    db.execute("""CREATE TABLE sample_committee(
                       n INTEGER PRIMARY KEY CHECK(n BETWEEN 1 AND 100),
                       observed TEXT NOT NULL, receipt TEXT NOT NULL) STRICT""")
                elif kind != _APP_ID or tables != [(_TABLE,)]:
                    raise ValueError("意外的数据库，不能运行演练")
                count, last = db.execute(
                    "SELECT count(*),coalesce(max(n),0) FROM sample_committee"
                ).fetchone()
                if count != last:
                    raise ValueError("演练历史不连续")
        except BaseException:
            self._db.close()
            raise

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_) -> None:
        self._db.close()

    @property
    def progress(self) -> int:
        return self._db.execute("SELECT count(*) FROM sample_committee").fetchone()[0]

    def _load(self, day: int, stage: Stage) -> dict:
        row = self._db.execute(
            "SELECT receipt FROM sample_committee WHERE n=?", (_index(day, stage),)
        ).fetchone()
        if row is None:
            raise PermissionError("未到公开或复核时间")
        return json.loads(row[0])

    def published(self, day: int) -> dict:
        """The director's only research projection. No private receipts, notes or tools."""
        return self._load(day, "publish")

    def decision(self, day: int) -> dict:
        return self._load(day, "director")

    def step(self, day: int, stage: Stage, observed: datetime) -> int:
        n = _index(day, stage)
        when = local(observed)
        if when < clock(day, stage):
            raise ValueError("不能提前推进")
        with self._db as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT n,observed FROM sample_committee ORDER BY n DESC LIMIT 1"
            ).fetchone()
            if row and row[0] >= n:
                return n
            if n != 1 + (row[0] if row else 0):
                raise ValueError("须逐步记录，不能跨过中断或漏测")
            stamp = _stamp(when)
            if row and stamp < row[1]:
                raise ValueError("观察时间不能倒退")
            receipt = self._advance(day, stage, when)
            db.execute(
                "INSERT INTO sample_committee VALUES(?,?,?)",
                (
                    n,
                    stamp,
                    json.dumps(receipt, sort_keys=True, allow_nan=False, separators=(",", ":")),
                ),
            )
        return n

    def _advance(self, day: int, stage: Stage, now: datetime) -> dict:
        if stage == "open":
            delta = now - clock(day, stage)
            return {
                "missed": delta >= timedelta(minutes=1),
                "lateMs": delta // timedelta(milliseconds=1),
            }
        if stage == "freeze":
            previous = self._load(day - 1, "freeze") if day > 1 else {}
            prior = previous.get("revision", 0)
            unavailable = {
                "revision": prior,
                "fact": previous.get("fact"),
                "task": None,
                "missing": True,
            }
            if now >= clock(day, "review"):
                return unavailable
            cutoff = clock(day, "freeze")
            fact = visible(self._feed, cutoff)
            if fact is None:
                return unavailable
            revision = fact.revision
            marker = {
                "amount": fact.amount_fen,
                "published": _stamp(fact.published) if fact.published else None,
                "received": _stamp(fact.received),
                "usable": _stamp(fact.usable),
            }
            if revision < prior or (revision == prior and previous.get("fact") != marker):
                raise ValueError("不能用迟到内容覆盖已封存的公告")
            return {
                "revision": revision,
                "fact": marker,
                "task": reason(day, revision, prior),
                "missing": False,
            }
        snap = self._load(day, "freeze")
        if stage == "review":
            if not snap["task"]:
                return {"state": "no_task"}
            if now >= clock(day, "publish"):
                return {"state": "missed"}
            return {
                "state": "observed",
                "at": _stamp(now),
                **_review(day, snap["task"], snap["fact"]["amount"], now),
            }
        if stage == "publish":
            research = self._load(day, "review")
            # Project explicitly. Never expose a dossier or internal channel record.
            sealed = research.get("sealed", {})
            votes = {team: sealed.get(team) for team in ("A", "B", "C")} if snap["task"] else {}
            return {
                "session": day,
                "day": SESSIONS[day - 1].isoformat(),
                "revision": snap["revision"] if not snap["missing"] else None,
                "task": snap["task"],
                "t0": _stamp(clock(day, "freeze")),
                "t1": _stamp(clock(day, "publish")),
                "publishedAt": _stamp(now),
                "sealAt": research.get("at") if any(votes.values()) else None,
                "opinions": votes,
                "intervention": [
                    k for k, v in research.get("channels", {}).items() if v["intervened"]
                ],
                "missing": [k for k, v in votes.items() if v is None],
                "study": _ID if "dExcessBp" in research else None,
                "dExcessBp": research.get("dExcessBp"),
            }
        public = self.published(day)
        # Only this projection reaches the synthetic director. No ranking,
        # trade, or extra allocation is permitted in a twenty-day window.
        return {
            "t2": _stamp(now),
            "teamCount": sum(v is not None for v in public["opinions"].values()),
            "policy": "observe_only",
            "extraBp": 0,
            "labBp": 0,
            "reviewDate": next_review(day).isoformat()
            if public["task"] == "long_review" and public["opinions"].get("B")
            else None,
        }

    def summary(self) -> dict:
        if self.progress != len(SESSIONS) * len(STAGES):
            raise PermissionError("尚未完成所有轮次，不生成月度结果")
        days = range(1, len(SESSIONS) + 1)
        private = [self._load(i, "review") for i in days]
        channels = [c for r in private for c in r.get("channels", {}).values()]
        public = [self.published(i) for i in days]
        directors = [self.decision(i) for i in days]
        return {
            "basis": "synthetic",
            "sessions": len(SESSIONS),
            "steps": self.progress,
            "topics": sum(p["task"] == "original" for p in public),
            "corrections": sum(p["task"] == "correction" for p in public),
            "tasks": [p for p in public if p["task"]],
            "missedOpen": [i for i in days if self._load(i, "open")["missed"]],
            "missingEvidence": [i for i in days if self._load(i, "freeze")["missing"]],
            "absent": sum(len(p["missing"]) for p in public),
            "sealed": sum(d["teamCount"] for d in directors),
            "strict": sum(c["status"] == "completed" and not c["intervened"] for c in channels),
            "requests": sum(c["requests"] for c in channels),
            "quotaPaused": sum(c["status"] == "paused" for c in channels),
            "pending": sum(c["pending"] for c in channels),
            "tokens": sum(c["tokens"] for c in channels),
            "studies": len({p["study"] for p in public if p["study"]}),
            "directors": len(directors),
            "extraBp": sum(d["extraBp"] for d in directors),
            "labBp": sum(d["labBp"] for d in directors),
            "nextReview": [d["reviewDate"] for d in directors if d["reviewDate"]],
            "realSessions": 0,
            "externalRequests": 0,
            "spentFen": 0,
            "orders": 0,
        }
