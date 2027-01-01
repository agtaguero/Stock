"""Hold synthetic, non-monetary allowance across offline scheduling processes.

A book is a fixed rehearsal roster. It has no provider client, live credentials,
model text, service endpoint or authority to run a tool, adopt a claim or trade.
Window data supplied by the fixture excludes this book's own consumption.
"""

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from typing import Literal, cast
from uuid import uuid4

from packages.contracts.pilot_research import CloudProvider
from services.foundation.rehearsal import RestorableStore

from .p2_catalog import Scope, natural
from .p2_routing import Choice, Cut, Job, Pin, Profile, Reason, preview, recheck
from .pilot_cloud import Blocked
from .policy import Quota

PROVIDERS: tuple[CloudProvider, ...] = ("openai", "deepseek", "qwen")
SHORT, WEEK = 60, 604800  # accelerated short window for the fixture only
SLOTS = 2  # separate for each route
EPOCH = datetime(2026, 12, 28, tzinfo=UTC)
type Stage = Literal["reserved", "refused", "released", "sent", "unknown", "settled"]


def _require(ok: bool) -> None:
    if not ok:
        raise Blocked("预留记录与本次演练不符")


@dataclass(frozen=True, slots=True)
class Step:
    plan: int
    term: int
    topic: int
    event: int
    snapshot: int
    ordinal: int
    job: Job

    def __post_init__(self):
        _require(
            type(self.job) is Job
            and natural(self.snapshot, 1)
            and all(natural(k, 1) for k in self.key)
        )
        _require(natural(self.job.units, 1, 1_000_000))

    @property
    def key(self) -> tuple[int, ...]:
        return (self.plan, self.term, self.topic, self.event, self.ordinal)

    def manifest(self) -> list:
        j = self.job
        s = j.scope
        return [
            self.key,
            self.snapshot,
            j.number,
            j.role,
            s.provider,
            s.account,
            s.workspace,
            s.location,
            s.host,
            s.revision,
            [(p.model, p.revision) for p in j.approved],
            j.due,
            j.units,
            j.controlled,
            sorted(j.fields),
            [(sorted(m.fields), sorted(m.allowed), m.expires_at) for m in j.materials],
        ]


@dataclass(frozen=True, slots=True)
class Ticket:
    copy: str
    operation: str
    number: int
    scope: Scope
    pin: Pin
    sent: int


@dataclass(frozen=True, slots=True)
class Reading:
    """An already attributed synthetic meter reading. No inference from token counts."""

    ticket: Ticket
    reference: int
    units: int

    def __post_init__(self):
        _require(
            type(self.ticket) is Ticket
            and natural(self.ticket.number, 1)
            and natural(self.ticket.sent)
            and type(self.ticket.scope) is Scope
            and type(self.ticket.pin) is Pin
        )
        _require(natural(self.reference, 1) and natural(self.units, 0, 1_000_000))


@dataclass(frozen=True, slots=True)
class Entry:
    number: int
    status: Stage
    reason: str
    reserved: int
    actual: int | None


@dataclass(frozen=True, slots=True)
class Usage:
    waiting: int
    sent: int
    unknown: int
    short_spent: int
    weekly_spent: int
    slots: int
    frozen: bool

    @property
    def held(self) -> int:
        return self.waiting + self.sent + self.unknown


def _cancel(db: sqlite3.Connection, why: str, provider: CloudProvider | None = None) -> None:
    db.execute(
        """UPDATE calls SET stage=CASE WHEN stage='reserved' THEN 'released' ELSE 'unknown' END,
             reason=? WHERE stage IN ('reserved','sent') AND (? IS NULL OR provider=?)""",
        (why, provider, provider),
    )


class Book(RestorableStore):
    """One quota namespace per provider. Scope changes never grant more units."""

    _name = "p2-test-reservations.sqlite"
    _app_id = 0x52535631
    _tables = {
        "roster": """CREATE TABLE roster(id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL,
            epoch INTEGER NOT NULL, stopped INTEGER NOT NULL) STRICT""",
        "calls": """CREATE TABLE calls(number INTEGER PRIMARY KEY, provider TEXT NOT NULL,
             pin TEXT, edition TEXT, accepted INTEGER NOT NULL,
             stage TEXT NOT NULL CHECK(stage IN ('reserved','refused','released','sent','unknown','settled')),
             reason TEXT NOT NULL, units INTEGER NOT NULL, sent INTEGER, actual INTEGER,
             operation TEXT UNIQUE, reference INTEGER, settled INTEGER, UNIQUE(provider,reference)) STRICT""",
        "frozen": "CREATE TABLE frozen(provider TEXT PRIMARY KEY, reason TEXT NOT NULL) STRICT",
    }

    def __init__(self, folder: Path, roster: tuple[Step, ...]):
        _require(
            type(roster) is tuple
            and 0 < len(roster) <= 1024
            and all(type(s) is Step for s in roster)
        )
        self._jobs = {s.job.number: s.job for s in roster}
        _require(len(self._jobs) == len(roster) == len({s.key for s in roster}))
        canonical = [s.manifest() for s in sorted(roster, key=lambda s: s.job.number)]
        version = sha256(json.dumps(canonical, separators=(",", ":")).encode()).hexdigest()
        super().__init__(folder)
        try:
            with self._db as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute("INSERT OR IGNORE INTO roster VALUES (1,?,1,0)", (version,))
                row = db.execute("SELECT version,epoch FROM roster").fetchone()
                _require(row["version"] == version)
                self._epoch = row["epoch"]
        except BaseException:
            self._db.close()
            raise

    @contextmanager
    def _transaction(self, now: int) -> Iterator[sqlite3.Connection]:
        _require(natural(now, 0, 365 * 86400))
        with self._at(EPOCH + timedelta(seconds=now)) as db:
            _require(db.execute("SELECT epoch FROM roster").fetchone()[0] == self._epoch)
            # Pending work that nobody claims must not block a following
            # batch past deadline. Never infer that a sent call was unused.
            expired = [(n,) for n, job in self._jobs.items() if job.due <= now]
            if expired:
                db.executemany(
                    """UPDATE calls SET stage='released',reason='expired'
                       WHERE number=? AND stage='reserved'""",
                    expired,
                )
            yield db

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        db.execute("UPDATE roster SET stopped=1, epoch=epoch+1")
        _cancel(db, "restore")

    @staticmethod
    def _usage(db: sqlite3.Connection, provider: CloudProvider, now: int) -> Usage:
        _require(provider in PROVIDERS)
        row = db.execute(
            """SELECT
            COALESCE(sum(units) FILTER (WHERE stage='reserved'),0),
            COALESCE(sum(units) FILTER (WHERE stage='sent'),0),
            COALESCE(sum(units) FILTER (WHERE stage='unknown'),0),
            COALESCE(sum(actual) FILTER (WHERE sent>=?),0),
            COALESCE(sum(actual) FILTER (WHERE sent>=?),0),
            count(*) FILTER (WHERE stage IN ('sent','unknown'))
            FROM calls WHERE provider=?""",
            (now - now % SHORT, now - now % WEEK, provider),
        ).fetchone()
        frozen = db.execute(
            "SELECT stopped OR EXISTS(SELECT 1 FROM frozen WHERE provider=?) FROM roster",
            (provider,),
        ).fetchone()[0]
        if row is None:
            raise Blocked("缺少演练窗口")
        return Usage(row[0], row[1], row[2], row[3], row[4], row[5], bool(frozen))

    def usage(self, provider: CloudProvider, now: int) -> Usage:
        with self._transaction(now) as db:
            return self._usage(db, provider, now)

    def entries(self) -> tuple[Entry, ...]:
        return tuple(
            Entry(*r)
            for r in self._db.execute(
                "SELECT number,stage,reason,units,actual FROM calls ORDER BY number"
            )
        )

    def _available(
        self,
        db: sqlite3.Connection,
        profiles: tuple[Profile, ...],
        now: int,
        *,
        include_waiting: bool,
    ) -> tuple[Profile, ...]:
        preview((), profiles, now)

        def adjusted(p: Profile) -> Profile:
            u = self._usage(db, p.active.provider, now)
            pending = u.sent + u.unknown + (u.waiting if include_waiting else 0)

            def limit(w: Quota, consumed: int) -> Quota:
                if not natural(w.pending):
                    return w
                return replace(w, pending=w.pending + pending + consumed)

            ch = replace(
                p.channel,
                short=limit(p.channel.short, u.short_spent),
                weekly=limit(p.channel.weekly, u.weekly_spent),
            )
            return replace(p, channel=ch, paused=u.frozen or p.paused)

        return tuple(adjusted(p) for p in profiles)

    def reserve(
        self, numbers: tuple[int, ...], profiles: tuple[Profile, ...], now: int
    ) -> tuple[int, ...]:
        """Return only newly reserved steps. A replay cannot re-authorize an old refusal."""
        _require(
            type(numbers) is tuple
            and 0 < len(numbers) <= 1024
            and all(natural(k, 1) and k in self._jobs for k in numbers)
        )
        with self._transaction(now) as db:
            return self._reserve(db, numbers, profiles, now)

    def _reserve(
        self,
        db: sqlite3.Connection,
        numbers: tuple[int, ...],
        profiles: tuple[Profile, ...],
        now: int,
    ) -> tuple[int, ...]:
        seen = {r[0] for r in db.execute("SELECT number FROM calls")}
        candidates = tuple(self._jobs[n] for n in set(numbers) - seen)
        available = self._available(db, profiles, now, include_waiting=True)
        winners = []
        for c in preview(candidates, available, now).choices:
            j = c.job
            if c.pin:
                winners.append(j.number)
            db.execute(
                "INSERT INTO calls(number,provider,pin,edition,accepted,stage,reason,units) VALUES (?,?,?,?,?,?,?,?)",
                (
                    j.number,
                    j.scope.provider,
                    c.pin.model if c.pin else None,
                    c.pin.revision if c.pin else None,
                    now,
                    "reserved" if c.pin else "refused",
                    c.reason,
                    c.assigned,
                ),
            )
        return tuple(winners)

    def claim(self, number: int, profiles: tuple[Profile, ...], now: int) -> Ticket | None:
        """Local handoff only. Recompute in priority order and never backfill refusals."""
        _require(natural(number, 1) and number in self._jobs)
        with self._transaction(now) as db:
            return self._claim(db, number, profiles, now)

    def _claim(
        self, db: sqlite3.Connection, number: int, profiles: tuple[Profile, ...], now: int
    ) -> Ticket | None:
        service = self._jobs[number].scope.provider
        rows = db.execute(
            "SELECT * FROM calls WHERE stage='reserved' AND provider=?", (service,)
        ).fetchall()
        if not any(r["number"] == number for r in rows):
            return None
        available = self._available(db, profiles, now, include_waiting=False)
        pinned = tuple(
            Choice(self._jobs[r["number"]], cast(Reason, r["reason"]), Pin(r["pin"], r["edition"]))
            for r in rows
        )
        old = Cut(max(r["accepted"] for r in rows), pinned)
        checked = recheck(old, available, now)
        valid = []
        for c in checked.choices:
            if c.pin is not None:
                valid.append(c.job)
            else:
                db.execute(
                    "UPDATE calls SET stage='released',reason=? WHERE number=?",
                    (c.reason, c.job.number),
                )
        if not valid or self._usage(db, service, now).slots >= SLOTS:
            return None
        head = preview(tuple(valid), available, now).choices[0]
        if head.job.number != number or head.pin is None:
            return None
        operation = uuid4().hex
        db.execute(
            "UPDATE calls SET stage='sent',sent=?,operation=?,reason='handoff' WHERE number=?",
            (now, operation, number),
        )
        return Ticket(self._scope, operation, number, head.job.scope, head.pin, now)

    def lost(self, ticket: Ticket, now: int) -> bool:
        """The test transport ended without proof. Keep both slot and maximum units."""
        _require(
            type(ticket) is Ticket
            and ticket.copy == self._scope
            and natural(ticket.number, 1)
            and ticket.number in self._jobs
            and natural(ticket.sent)
            and type(ticket.pin) is Pin
            and ticket.scope == self._jobs[ticket.number].scope
        )
        with self._transaction(now) as db:
            return (
                db.execute(
                    """
                UPDATE calls SET stage='unknown',reason='interrupted' WHERE stage='sent'
                AND number=? AND operation=? AND pin=? AND edition=? AND sent=?""",
                    (
                        ticket.number,
                        ticket.operation,
                        ticket.pin.model,
                        ticket.pin.revision,
                        ticket.sent,
                    ),
                ).rowcount
                == 1
            )

    def recover(self, now: int) -> None:
        """Fence old schedulers. Unsent holds release, uncertain handoffs do not."""
        with self._transaction(now) as db:
            self._recover(db)
        self._epoch += 1

    def _recover(self, db: sqlite3.Connection) -> None:
        db.execute("UPDATE roster SET epoch=epoch+1")
        _cancel(db, "restart")

    def stop(self, now: int, provider: CloudProvider | None = None) -> None:
        _require(provider is None or provider in PROVIDERS)
        with self._transaction(now) as db:
            if provider is None:
                db.execute("UPDATE roster SET stopped=1")
            else:
                db.execute("INSERT OR IGNORE INTO frozen VALUES(?,'revoked')", (provider,))
            _cancel(db, "stop", provider)

    def settle(self, reading: Reading, now: int) -> bool:
        """Only reconcile usage. Never admit text, create work or change a model choice."""
        _require(type(reading) is Reading)
        ticket = reading.ticket
        _require(ticket.copy == self._scope and ticket.number in self._jobs)
        with self._transaction(now) as db:
            return self._settle(db, reading, now)

    def _settle(self, db: sqlite3.Connection, reading: Reading, now: int) -> bool:
        ticket = reading.ticket
        service = ticket.scope.provider
        row = db.execute("SELECT * FROM calls WHERE number=?", (ticket.number,)).fetchone()
        if row is None or row["stage"] not in ("sent", "unknown", "settled"):
            raise Blocked("未交接的任务无用量回执")
        _require(
            ticket.scope == self._jobs[ticket.number].scope
            and row["sent"] == ticket.sent
            and row["operation"] == ticket.operation
            and ticket.pin == Pin(row["pin"], row["edition"])
        )
        if row["stage"] == "settled":
            _require((reading.reference, reading.units) == (row["reference"], row["actual"]))
            return False
        _require(
            not db.execute(
                "SELECT 1 FROM calls WHERE provider=? AND reference=?",
                (service, reading.reference),
            ).fetchone()
        )
        db.execute(
            "UPDATE calls SET stage='settled',actual=?,reference=?,settled=?,reason='meter' WHERE number=?",
            (reading.units, reading.reference, now, ticket.number),
        )
        if reading.units > row["units"]:
            db.execute("INSERT OR IGNORE INTO frozen VALUES(?,'overrun')", (service,))
            _cancel(db, "overrun", service)
        return True
