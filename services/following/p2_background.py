"""B-BG/1. Exercise window, link and worker lifetimes against a closed local journal.

There is no transport, address, daemon, timer or desktop profile here. Simulated link
state never opens a socket. Each worker synchronizes one fixed event catalog, never a user-selected stream.
"""

import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from pathlib import Path
from typing import override

from services.foundation.rehearsal import second

from .p2_batches import RollMessage
from .p2_digests import DigestRelay
from .p2_queue import Channel, Message, Notice, _channel, _Delivery, _Follower
from .p2_relay import _RELAY, _Proofs


class Permit(StrEnum):
    OFF = "off"
    WINDOW = "window"
    CONTINUE = "continue"


class Stopped(ValueError):
    """A new owner or a stopped process cannot mutate the old worker's queue."""


@dataclass(frozen=True, slots=True)
class Entry:
    message: Message
    delay: int
    expired_when_seen: bool
    superseded: bool


class _Worker(_Delivery):
    """One explicit worker at a time. Opening the file never grants or resumes delivery."""

    _worker_tables = {
        "worker": """CREATE TABLE worker(
            singleton INTEGER PRIMARY KEY CHECK(singleton=1), owner INTEGER NOT NULL,
            active INTEGER NOT NULL CHECK(active IN (0,1)), phase INTEGER NOT NULL,
            visible INTEGER NOT NULL CHECK(visible IN (0,1)), online INTEGER NOT NULL CHECK(online IN (0,1)),
            watermark INTEGER) STRICT""",
        "permits": """CREATE TABLE permits(
            channel TEXT PRIMARY KEY REFERENCES permissions, generation INTEGER NOT NULL,
            revision INTEGER NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('off','window','continue')),
            until INTEGER NOT NULL) STRICT""",
    }

    def __init__(self, folder: Path):
        super().__init__(folder)
        self._owner: int | None = None
        self._pid = os.getpid()

    @staticmethod
    def _stop(db: sqlite3.Connection) -> None:
        db.execute("DELETE FROM permits")
        db.execute("UPDATE worker SET active=0,visible=0,online=0,watermark=NULL")

    @classmethod
    def _due(cls, stamp: int) -> tuple[Notice, ...]:
        return tuple(m for m in cls._catalog if second(m.start) <= stamp)

    def begin(self, at: datetime) -> None:
        """Explicit takeover. Superseded handles cannot use begin to take ownership back."""
        if self._owner is not None or self._pid != os.getpid():
            raise Stopped("请重新打开演练再接管")
        with super()._at(at) as db:
            self._stop(db)
            owner = db.execute(
                """INSERT INTO worker VALUES(1,1,1,0,0,0,NULL)
                ON CONFLICT(singleton) DO UPDATE SET owner=owner+1,active=1,phase=0
                RETURNING owner"""
            ).fetchone()[0]
        self._owner = owner

    @override
    @contextmanager
    def _at(self, at: datetime) -> Iterator[sqlite3.Connection]:
        if self._owner is None or self._pid != os.getpid():
            raise Stopped("尚未接管演练")
        with super()._at(at) as db:
            if not db.execute(
                "SELECT 1 FROM worker WHERE active=1 AND owner=?", (self._owner,)
            ).fetchone():
                raise Stopped("工作进程已停止或更换")
            yield db

    def stop(self, at: datetime) -> None:
        with self._at(at) as db:
            self._stop(db)

    def window(self, visible: bool, at: datetime) -> None:
        if type(visible) is not bool:
            raise ValueError("请明确窗口状态")
        with self._at(at) as db:
            db.execute(
                "UPDATE worker SET visible=?,phase=phase+1 WHERE visible<>?", (visible, visible)
            )

    def link(self, online: bool, at: datetime) -> None:
        if type(online) is not bool:
            raise ValueError("请明确模拟网络状态")
        with self._at(at) as db:
            db.execute(
                "UPDATE worker SET online=?,phase=phase+1,watermark=NULL WHERE online<>?",
                (online, online),
            )

    def permit(self, channel: Channel, mode: Permit, at: datetime, *, seconds: int = 86400) -> bool:
        """Grant only in the foreground, independently for one continuous subscription."""
        _channel(channel)
        if type(mode) is not Permit or type(seconds) is not int or not 1 <= seconds <= 86400:
            raise ValueError("请选择明确的许可范围和一天以内的有效期")
        with self._at(at) as db:
            if mode is Permit.OFF:
                return bool(
                    db.execute(
                        "UPDATE permits SET mode='off',revision=revision+1 WHERE channel=? AND mode!='off'",
                        (channel,),
                    ).rowcount
                )
            current = db.execute(
                """SELECT generation FROM permissions,worker
                WHERE channel=? AND since IS NOT NULL AND visible=1""",
                (channel,),
            ).fetchone()
            if current is None:
                return False
            db.execute(
                """INSERT INTO permits VALUES(?,?,1,?,?)
                ON CONFLICT(channel) DO UPDATE SET generation=excluded.generation,
                mode=excluded.mode,until=excluded.until,revision=revision+1""",
                (channel, current[0], mode.value, second(at) + seconds),
            )
            return True

    @override
    def publish(self, message: Notice, at: datetime) -> bool:
        raise ValueError("后台演练只能整批同步固定事件")

    def reconcile(self, at: datetime) -> bool:
        """Commit every due plan newest first. A dropped or stale snapshot cannot dispatch."""
        stamp = second(at)
        with self._at(at) as db:
            self._expire(db, stamp)
            if not db.execute("SELECT 1 FROM worker WHERE online=1").fetchone():
                return False
            items = self._due(stamp)
            for message in reversed(items):
                self._publish_locked(db, message, stamp)
            db.execute("UPDATE worker SET watermark=?", (len(items),))
            return True

    @classmethod
    @override
    def _dispatch_revision(
        cls, db: sqlite3.Connection, channel: Channel, stamp: int, *, detail: bool = False
    ) -> tuple[int, ...] | None:
        row = db.execute(
            """SELECT w.owner,w.phase,g.revision FROM worker w
            JOIN permits g JOIN permissions p USING(channel,generation)
            WHERE w.active=1 AND w.online=1 AND w.watermark=? AND g.channel=?
              AND p.since IS NOT NULL AND g.until>? AND g.mode!='off'
              AND (w.visible=1 OR (g.mode='continue' AND ?=0))""",
            (len(cls._due(stamp)), channel, stamp, detail),
        ).fetchone()
        return tuple(row) if row is not None else None


class RollRelay(_Worker, _Proofs, _Follower):
    """Distinct B-ROLL ledger. The previous session cannot grant the next send."""

    _name = "synthetic-overnight-v1.sqlite"
    _app_id = 0x504E4232
    _catalog = RollMessage
    _tables = {**_Delivery._tables, "relay": _RELAY, **_Worker._worker_tables}

    @staticmethod
    @override
    def _disable(db: sqlite3.Connection) -> None:
        _Delivery._disable(db)
        _Worker._stop(db)


class Background(_Worker, DigestRelay):
    """Original M9/M10 journal and opt-in reports."""

    _name = "synthetic-background-v1.sqlite"
    _app_id = 0x504E4231
    _tables = {**DigestRelay._tables, **_Worker._worker_tables}

    @staticmethod
    @override
    def _disable(db: sqlite3.Connection) -> None:
        DigestRelay._disable(db)
        Background._stop(db)

    @override
    def stop(self, at: datetime) -> None:
        super().stop(at)
        self._reviews.clear()

    def journal(self) -> tuple[Entry, ...]:
        """A late version can be historical even when no channel ever had a queue slot."""
        records = self._db.execute(
            """SELECT message,seen,
            EXISTS(SELECT 1 FROM published n WHERE n.plan=p.plan AND n.version>p.version)
            FROM published p ORDER BY seen,plan,version"""
        )
        return tuple(
            Entry(m, seen - second(m.start), seen >= second(m.end), bool(older))
            for key, seen, older in records
            for m in (Message(key),)
        )
