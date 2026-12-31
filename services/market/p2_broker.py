"""M01. Durable five-second reservations for a closed catalogue of fictitious feeds.

Only the trusted replay controller owns this store. Reader, tenure and work
identifiers are opaque references within that controller, not network credentials.
There is no transport and no way to supply a price, provider or free-form field.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from datetime import datetime
from enum import StrEnum
from types import MappingProxyType
from uuid import uuid4

from services.foundation.rehearsal import RestorableStore, second
from services.market.p2_collection import Delivery, Feed


class Seat(StrEnum):
    WINDOW1 = "window1"
    WINDOW2 = "window2"
    A = "A"
    B = "B"
    C = "C"
    TOOL = "tool"


class Tier(StrEnum):
    SHARED = "shared"
    PRIVATE = "private"
    SECOND = "separate"


_BASE = Feed(
    "demo",
    "permit-1",
    "snapshot",
    "XSHE/stock/990009@2026-12-29",
    frozenset(("price", "status")),
    False,
)
_FEEDS = MappingProxyType(
    {
        Tier.SHARED: _BASE,
        Tier.PRIVATE: replace(_BASE, private=True),
        Tier.SECOND: replace(_BASE, permit="permit-2"),
    }
)
_WINDOW = {Seat.WINDOW1, Seat.WINDOW2}
_CYCLE = 5
_TERM = 12
_KEEP = 12


@dataclass(frozen=True, slots=True)
class Reader:
    key: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Tenure:
    generation: int
    key: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Work:
    key: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Counts:
    """Operator view, last twelve cycles. Never passed to a subscriber."""

    active: int
    pending: int
    published: int
    gaps: int


class Broker(RestorableStore):
    _name = "synthetic-collection-v1.sqlite"
    _app_id = 0x50434C31
    _tables = {
        "leader": """CREATE TABLE leader (
            id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL,
            holder TEXT NOT NULL, expires INTEGER NOT NULL) STRICT""",
        "subscriptions": """CREATE TABLE subscriptions (
            reader TEXT PRIMARY KEY, seat TEXT NOT NULL, tier TEXT NOT NULL,
            audience TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE(seat,tier)) STRICT""",
        "cycles": """CREATE TABLE cycles (
            work TEXT PRIMARY KEY, generation INTEGER NOT NULL, slot INTEGER NOT NULL,
            tier TEXT NOT NULL, audience TEXT NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('pending','gap','done')),
            UNIQUE(slot,tier,audience)) STRICT""",
        "targets": """CREATE TABLE targets (
            work TEXT NOT NULL REFERENCES cycles(work) ON DELETE CASCADE,
            reader TEXT NOT NULL REFERENCES subscriptions(reader) ON DELETE CASCADE,
            PRIMARY KEY(work,reader)) STRICT""",
    }

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        db.execute("DELETE FROM subscriptions")
        db.execute("UPDATE leader SET holder='',expires=-1")
        db.execute("UPDATE cycles SET state='gap' WHERE state='pending'")

    @contextmanager
    def _tick(self, at: datetime) -> Iterator[sqlite3.Connection]:
        now = second(at)
        slot = now // _CYCLE
        with self._at(at) as db:
            db.execute("DELETE FROM subscriptions WHERE expires<=?", (now,))
            db.execute("DELETE FROM cycles WHERE slot<=?", (slot - _KEEP,))
            db.execute(
                """UPDATE cycles SET state='gap' WHERE state='pending'
                       AND (slot<>? OR NOT EXISTS (SELECT 1 FROM targets WHERE work=cycles.work)
                       OR NOT EXISTS (
                           SELECT 1 FROM leader WHERE expires>? AND generation=cycles.generation))""",
                (slot, now),
            )
            yield db
            db.execute("""UPDATE cycles SET state='gap' WHERE state='pending'
                     AND NOT EXISTS (SELECT 1 FROM targets WHERE work=cycles.work)""")

    def subscribe(self, seat: Seat, tier: Tier, at: datetime, until: datetime) -> Reader:
        """An explicit grant. Closing and reopening always changes the reader reference."""
        end = second(until)
        if type(seat) is not Seat or type(tier) is not Tier or end <= second(at):
            raise ValueError("演练订阅和到期时间须明确")
        if (tier is Tier.PRIVATE and seat not in (Seat.A, Seat.B)) or (
            tier is Tier.SECOND and seat is not Seat.C
        ):
            raise PermissionError("该席位无此测试许可")
        with self._tick(at) as db:
            row = db.execute(
                "SELECT reader,expires FROM subscriptions WHERE seat=? AND tier=?", (seat, tier)
            ).fetchone()
            if row:
                if row["expires"] != end:
                    raise ValueError("现有测试许可变更前须撤销")
                return Reader(row["reader"])
            key = uuid4().hex
            db.execute(
                "INSERT INTO subscriptions VALUES(?,?,?,?,?)",
                (key, seat, tier, seat if _FEEDS[tier].private else "", end),
            )
            return Reader(key)

    def unsubscribe(self, reader: Reader, at: datetime) -> bool:
        with self._tick(at) as db:
            return (
                type(reader) is Reader
                and db.execute("DELETE FROM subscriptions WHERE reader=?", (reader.key,)).rowcount
                == 1
            )

    def close_windows(self, at: datetime, *, background: bool) -> None:
        if type(background) is not bool:
            raise ValueError("须明确是否允许关窗后继续")
        with self._tick(at) as db:
            if background:
                db.executemany("DELETE FROM subscriptions WHERE seat=?", [(w,) for w in _WINDOW])
            else:
                self._disable(db)

    @staticmethod
    def _owns(row: sqlite3.Row | None, lease: Tenure | None) -> bool:
        return (
            row is not None
            and type(lease) is Tenure
            and type(lease.generation) is int
            and row["generation"] == lease.generation
            and row["holder"] == lease.key
        )

    def acquire(self, at: datetime, takeover: Tenure | None = None) -> Tenure | None:
        now = second(at)
        with self._tick(at) as db:
            current = db.execute("SELECT * FROM leader").fetchone()
            active = current is not None and now < current["expires"]
            if takeover is not None:
                if not active or not self._owns(current, takeover):
                    return None
            elif active:
                return None
            owner = Tenure(1 if current is None else current["generation"] + 1, uuid4().hex)
            db.execute("UPDATE cycles SET state='gap' WHERE state='pending'")
            db.execute(
                "INSERT OR REPLACE INTO leader VALUES(1,?,?,?)",
                (owner.generation, owner.key, now + _TERM),
            )
            return owner

    def renew(self, lease: Tenure, at: datetime) -> bool:
        now = second(at)
        with self._tick(at) as db:
            if not self._owns(
                db.execute("SELECT * FROM leader WHERE expires>?", (now,)).fetchone(), lease
            ):
                return False
            db.execute("UPDATE leader SET expires=?", (now + _TERM,))
            return True

    def dispatch(self, lease: Tenure, at: datetime) -> tuple[Work, ...]:
        """Reserve and freeze the audience in one commit, before handing off any work."""
        now = second(at)
        with self._tick(at) as db:
            if not self._owns(
                db.execute("SELECT * FROM leader WHERE expires>?", (now,)).fetchone(), lease
            ):
                return ()
            work = []
            for tier, audience in db.execute(
                "SELECT DISTINCT tier,audience FROM subscriptions ORDER BY tier,audience"
            ):
                key = uuid4().hex
                created = db.execute(
                    """INSERT INTO cycles VALUES(?,?,?,?,?,'pending')
                    ON CONFLICT(slot,tier,audience) DO NOTHING""",
                    (key, lease.generation, now // _CYCLE, tier, audience),
                )
                if created.rowcount:
                    db.execute(
                        """INSERT INTO targets SELECT ?,reader FROM subscriptions
                               WHERE tier=? AND audience=?""",
                        (key, tier, audience),
                    )
                    work.append(Work(key))
            return tuple(work)

    def publish(self, lease: Tenure, work: Work, at: datetime) -> bool:
        """Seal exactly once, even with no readers left. No delivery to later subscribers."""
        now = second(at)
        with self._tick(at) as db:
            if type(work) is not Work or not self._owns(
                db.execute("SELECT * FROM leader WHERE expires>?", (now,)).fetchone(), lease
            ):
                return False
            row = db.execute(
                """UPDATE cycles SET state=CASE WHEN EXISTS(
                     SELECT 1 FROM targets WHERE work=cycles.work
                   ) THEN 'done' ELSE 'gap' END
                WHERE work=? AND generation=? AND slot=? AND state='pending' RETURNING state""",
                (work.key, lease.generation, now // _CYCLE),
            ).fetchone()
            return bool(row and row[0] == "done")

    def history(self, reader: Reader, at: datetime) -> tuple[Delivery, ...]:
        with self._tick(at) as db:
            if type(reader) is not Reader:
                return ()
            return tuple(
                Delivery(_FEEDS[Tier(tier)], slot, 1000 + slot % 100)
                for tier, slot in db.execute(
                    """SELECT tier,slot FROM targets JOIN cycles USING(work)
                  WHERE reader=? AND state='done' ORDER BY slot""",
                    (reader.key,),
                )
            )

    def counts(self, at: datetime) -> Counts:
        with self._tick(at) as db:
            n = db.execute("SELECT COUNT(*) FROM subscriptions").fetchone()[0]
            counts = dict(db.execute("SELECT state,COUNT(*) FROM cycles GROUP BY state"))
            return Counts(n, counts.get("pending", 0), counts.get("done", 0), counts.get("gap", 0))
