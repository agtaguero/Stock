"""M11 / AI04. Synthetic, metadata-only queue for one frozen B-team exercise.

The replay controller can activate a fixed permission, never edit the lineage,
provide text, supply a model name, or perform the actual export or network I/O.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from types import MappingProxyType
from typing import get_args
from uuid import uuid4

from packages.contracts.pilot_research import CloudProvider
from services.foundation.rehearsal import RestorableStore, second
from services.research.pilot_cloud import CLAIMS, FIELDS
from services.research.policy import Material, permitted


class Source(StrEnum):
    NOTICE = "notice"
    QUOTE = "quote"
    STUDY = "sample"
    COST = "cost"


class Item(StrEnum):
    TEXT = "text"
    DAILY = "daily"
    TOOL_TEXT = "tool-text"
    SUMMARY = "mixed-summary"
    QUOTE_FACTOR = "quote-factor"
    RECHECK = "synthetic-recheck"
    METRICS = "synthetic-metrics"


class Action(StrEnum):
    VIEW = "display"
    SEND = "send"
    AGAIN = "followup"
    SUMMARY = "summary"
    CACHE = "cache"
    SAVE = "save"
    EXPORT = "export"
    CALCULATE = "calculate"
    ADOPT = "adopt"


# Source ancestry stays on the trusted side. A "summary" or "tool" label
# on an attempted use cannot detach even a single restricted source.
_ANCESTRY = MappingProxyType(
    {
        Item.TEXT: (Source.NOTICE,),
        Item.DAILY: (Source.QUOTE,),
        Item.TOOL_TEXT: (Source.STUDY, Source.NOTICE),
        Item.SUMMARY: (Source.STUDY, Source.COST, Source.NOTICE),
        Item.QUOTE_FACTOR: (Source.QUOTE, Source.STUDY),
        Item.RECHECK: (Source.STUDY, Source.COST),
        Item.METRICS: (Source.STUDY,),
    }
)
_LOCAL = Material(frozenset({"local"}), frozenset({"display"}))
_TEST = Material(FIELDS | CLAIMS, frozenset(a.value for a in Action))
_POLICY = MappingProxyType(
    {Source.NOTICE: _LOCAL, Source.QUOTE: _LOCAL, Source.STUDY: _TEST, Source.COST: _TEST}
)
_CLOUD = {Action.SEND, Action.AGAIN, Action.SUMMARY}
_PROVIDERS = frozenset(get_args(CloudProvider.__value__))


@dataclass(frozen=True, slots=True)
class Selection:
    item: Item
    action: Action
    provider: CloudProvider | None = None

    def __post_init__(self):
        if (
            type(self.item) is not Item
            or type(self.action) is not Action
            or (
                self.action in _CLOUD
                and (type(self.provider) is not str or self.provider not in _PROVIDERS)
            )
            or (self.action not in _CLOUD and self.provider is not None)
        ):
            raise ValueError("测试资料、用途与通道不匹配")


@dataclass(frozen=True, slots=True)
class Attempt:
    key: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Usage:
    grants: int
    queued: int
    held: int
    allowed: int
    refused: int
    cancelled: int
    purged: int


class Rights(RestorableStore):
    """One task per item/use/channel per grant, irrespective of restarts."""

    _name = "synthetic-uses-v1.sqlite"
    _app_id = 0x50555331
    _tables = {
        "grants": """CREATE TABLE grants (source TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT""",
        "tasks": """CREATE TABLE tasks (ticket TEXT PRIMARY KEY, item TEXT NOT NULL, action TEXT NOT NULL,
                  provider TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('queued','used','held')),
                  UNIQUE (item,action,provider)) STRICT""",
        "parents": """CREATE TABLE parents (
                ticket TEXT NOT NULL REFERENCES tasks(ticket) ON DELETE CASCADE,
                source TEXT NOT NULL REFERENCES grants(source), PRIMARY KEY(ticket,source)) STRICT""",
        "totals": """CREATE TABLE totals (event TEXT PRIMARY KEY, count INTEGER NOT NULL) STRICT""",
    }

    @staticmethod
    def _count(db: sqlite3.Connection, event: str, n: int = 1) -> None:
        db.execute(
            """INSERT INTO totals VALUES (?,?) ON CONFLICT(event)
                    DO UPDATE SET count=count+excluded.count""",
            (event, n),
        )

    @staticmethod
    def _remove(db: sqlite3.Connection, source: Source) -> bool:
        removed = db.execute(
            """DELETE FROM tasks WHERE ticket IN
                      (SELECT ticket FROM parents WHERE source=?) RETURNING status""",
            (source,),
        ).fetchall()
        for outcome, status in (("cancelled", "queued"), ("purged", "held")):
            Rights._count(db, outcome, sum(r[0] == status for r in removed))
        return db.execute("DELETE FROM grants WHERE source=?", (source,)).rowcount == 1

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        for source in Source:
            Rights._remove(db, source)

    @contextmanager
    def _tick(self, at: datetime) -> Iterator[sqlite3.Connection]:
        with self._at(at) as db:
            expired = db.execute(
                "SELECT source FROM grants WHERE expires<=?", (second(at),)
            ).fetchall()
            for row in expired:
                self._remove(db, Source(row[0]))
            yield db

    def activate(self, source: Source, at: datetime, until: datetime) -> bool:
        end = second(until)
        if type(source) is not Source or end <= second(at):
            raise ValueError("只接受固定范围的有效测试许可")
        with self._tick(at) as db:
            # An accidental renew cannot extend a grant or reissue an existing task.
            return (
                db.execute("INSERT OR IGNORE INTO grants VALUES (?,?)", (source, end)).rowcount == 1
            )

    def revoke(self, source: Source, at: datetime) -> bool:
        if type(source) is not Source:
            raise ValueError("未知测试资料")
        with self._tick(at) as db:
            return self._remove(db, source)

    @staticmethod
    def _allow(db: sqlite3.Connection, s: Selection, now: int) -> bool:
        expiry = dict(db.execute("SELECT source,expires FROM grants"))
        for parent in _ANCESTRY[s.item]:
            policy = _POLICY[parent]
            grant = Material(policy.fields, policy.allowed, expiry.get(parent, 0))
            if not permitted((grant,), s.action.value, now, policy.fields):
                return False
            if s.action in _CLOUD and not permitted((grant,), "send", now, FIELDS):
                return False
        return True

    def prepare(self, s: Selection, at: datetime) -> Attempt | None:
        if type(s) is not Selection:
            raise ValueError("只接受固定的用途与通道")
        with self._tick(at) as db:
            if not self._allow(db, s, second(at)):
                self._count(db, "refused")
                return None
            key = (s.item, s.action, s.provider or "")
            saved = db.execute(
                """SELECT ticket,status FROM tasks WHERE
                          item=? AND action=? AND provider=?""",
                key,
            ).fetchone()
            if saved:
                return Attempt(saved["ticket"]) if saved["status"] == "queued" else None
            ticket = uuid4().hex
            db.execute("INSERT INTO tasks VALUES (?,?,?,?,'queued')", (ticket, *key))
            db.executemany(
                "INSERT INTO parents VALUES (?,?)", [(ticket, p) for p in _ANCESTRY[s.item]]
            )
            return Attempt(ticket)

    def commit(self, attempt: Attempt, at: datetime) -> bool:
        """Only record a permitted test use. Even storage is a reference, never a body."""
        if type(attempt) is not Attempt:
            raise ValueError("缺少测试申请")
        with self._tick(at) as db:
            row = db.execute(
                """SELECT * FROM tasks WHERE ticket=? AND status='queued'""", (attempt.key,)
            ).fetchone()
            if not row:
                return False
            s = Selection(Item(row["item"]), Action(row["action"]), row["provider"] or None)
            parents = {
                Source(r[0])
                for r in db.execute("SELECT source FROM parents WHERE ticket=?", (attempt.key,))
            }
            if parents != set(_ANCESTRY[s.item]) or not self._allow(db, s, second(at)):
                db.execute("DELETE FROM tasks WHERE ticket=?", (attempt.key,))
                self._count(db, "cancelled")
                return False
            status = "held" if s.action in (Action.CACHE, Action.SAVE) else "used"
            db.execute("UPDATE tasks SET status=? WHERE ticket=?", (status, attempt.key))
            self._count(db, "allowed")
            return True

    def report(self, at: datetime) -> Usage:
        with self._tick(at) as db:
            grants = db.execute("SELECT count(*) FROM grants").fetchone()[0]
            work = dict(db.execute("SELECT status,COUNT(*) FROM tasks GROUP BY status"))
            events = dict(db.execute("SELECT event,count FROM totals"))
            return Usage(
                grants,
                work.get("queued", 0),
                work.get("held", 0),
                events.get("allowed", 0),
                events.get("refused", 0),
                events.get("cancelled", 0),
                events.get("purged", 0),
            )
