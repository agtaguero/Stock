"""An isolated, single-owner test journal for B-IMPACT / 1.

Grants last only for the currently claimed epoch and never apply to an old
request. A revocation can race a running computation without accepting it.
No application store or grant to run external code is created here.
"""

import os
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import override

from services.foundation.rehearsal import RestorableStore, second

from .p2_limits import EXPECTED, Probe, Reading, Result, measure, reference


@dataclass(frozen=True, slots=True)
class Entry:
    request: int
    epoch: int
    probe: Probe
    trial: bool
    state: str
    values: tuple[int, ...]


def _key(n: int) -> None:
    if type(n) is not int or n not in range(1, 65):
        raise ValueError("最多登记 64 个固定编号")


def _entry(row: sqlite3.Row) -> Entry:
    return Entry(
        row["number"],
        row["epoch"],
        Probe(row["program"]),
        bool(row["trial"]),
        row["state"],
        tuple(int(s) for s in row["points"].split(",")) if row["points"] else (),
    )


def _checked(probe: Probe, value: Reading) -> Reading:
    if type(value) is Reading and type(value.result) is Result and type(value.values) is tuple:
        if not value.values and (
            value.result in (Result.UNAVAILABLE, Result.INVALID, Result.SUPERVISOR, Result.EXIT)
            or value.result is not Result.VERIFIED
            and value.result is EXPECTED[probe]
        ):
            return value
        if (
            value.result is Result.VERIFIED
            and EXPECTED[probe] is value.result
            and all(type(x) is int for x in value.values)
            and value.values == reference(probe)
        ):
            return value
    return Reading(Result.INVALID)


class LimitBook(RestorableStore):
    _name = "synthetic-impact-limits-v1.sqlite"
    _app_id = 0x504C4931
    _tables = {
        "permit": """CREATE TABLE permit(
            singleton INTEGER PRIMARY KEY CHECK(singleton=1), epoch INTEGER NOT NULL,
            armed INTEGER NOT NULL CHECK(armed IN (0,1))) STRICT""",
        "runs": """CREATE TABLE runs(
            number INTEGER PRIMARY KEY CHECK(number BETWEEN 1 AND 64), epoch INTEGER NOT NULL,
            program TEXT NOT NULL CHECK(program IN ('B','D','M','T','P')),
            trial INTEGER NOT NULL CHECK(trial IN (0,1)),
            state TEXT NOT NULL, requested INTEGER NOT NULL, started INTEGER,
            points TEXT, CHECK((state='verified')=(points IS NOT NULL))
        ) STRICT""",
    }

    def __init__(self, folder: Path):
        super().__init__(folder)
        self._pid = os.getpid()
        self._epoch: int | None = None

    @staticmethod
    def _advance(db: sqlite3.Connection, reason: str) -> int:
        db.execute("UPDATE runs SET state=? WHERE state IN ('queued','running')", (reason,))
        return db.execute("""INSERT INTO permit VALUES(1,1,0)
          ON CONFLICT(singleton) DO UPDATE SET epoch=epoch+1,armed=0 RETURNING epoch""").fetchone()[
            0
        ]

    @staticmethod
    @override
    def _disable(db: sqlite3.Connection) -> None:
        LimitBook._advance(db, "revoked")

    def begin(self, at: datetime) -> None:
        if self._pid != os.getpid() or self._epoch is not None:
            raise ValueError("需要以新连接重新复核")
        with self._at(at) as db:
            epoch = self._advance(db, "interrupted")
        self._epoch = epoch

    def _active(self, db: sqlite3.Connection) -> bool:
        if self._pid == os.getpid() and self._epoch is not None:
            row = db.execute("SELECT armed FROM permit WHERE epoch=?", (self._epoch,)).fetchone()
            if row is not None:
                return bool(row[0])
        raise ValueError("尚未领取，或本轮已停用")

    def stop(self, at: datetime) -> None:
        with self._at(at) as db:
            self._active(db)
            self._disable(db)

    def approve(self, at: datetime) -> bool:
        """Explicit trial opt-in only after the two formula and three limit checks."""
        with self._at(at) as db:
            self._active(db)
            states = list(
                db.execute(
                    "SELECT program,state FROM runs WHERE epoch=? AND trial=0", (self._epoch,)
                )
            )
            if set(row[0] for row in states) != {k.value for k in Probe} or any(
                EXPECTED[Probe(program)].value != state for program, state in states
            ):
                return False
            db.execute("UPDATE permit SET armed=1")
            return True

    def plan(self, request: int, probe: Probe, at: datetime, *, trial: bool = False) -> Entry:
        _key(request)
        if (
            type(probe) is not Probe
            or type(trial) is not bool
            or (trial and probe not in (Probe.ORIGINAL, Probe.SENSITIVITY))
        ):
            raise ValueError("只允许复核登记项目或按原式试算")
        with self._at(at) as db:
            armed = self._active(db)
            old = db.execute("SELECT * FROM runs WHERE number=?", (request,)).fetchone()
            if old is not None:
                record = _entry(old)
                if (record.probe, record.trial) != (probe, trial):
                    raise ValueError("同一编号不可改变内容")
                return record
            if armed and not trial:
                raise ValueError("请先停用再开启新一轮复核")
            state = "blocked" if trial and not armed else "queued"
            row = db.execute(
                "INSERT INTO runs VALUES(?,?,?,?,?,?,NULL,NULL) RETURNING *",
                (request, self._epoch, probe.value, trial, state, second(at)),
            ).fetchone()
            return _entry(row)

    def _claim(self, request: int, at: datetime) -> Probe | None:
        with self._at(at) as db:
            enabled = self._active(db)
            row = db.execute(
                """UPDATE runs SET state='running',started=?
                    WHERE number=? AND epoch=? AND state='queued' AND (trial=0 OR ?=1)
                    AND NOT EXISTS (SELECT 1 FROM runs WHERE state='running') RETURNING program""",
                (second(at), request, self._epoch, enabled),
            ).fetchone()
            return Probe(row[0]) if row is not None else None

    def run(self, request: int, at: datetime) -> Entry | None:
        _key(request)
        probe = self._claim(request, at)
        if probe is None:
            return self.get(request)
        try:
            reading = _checked(probe, measure(probe))
        except Exception:
            reading = Reading(Result.EXIT)
        # Do not hold a database transaction across subprocess startup or a deadline.
        # A stop, restore or takeover can invalidate the epoch without waiting for a reply.
        with self._db as db:
            db.execute("BEGIN IMMEDIATE")
            updated = db.execute(
                """UPDATE runs SET state=?,points=? WHERE number=? AND epoch=?
                AND state='running' AND EXISTS (SELECT 1 FROM permit JOIN clock ON clock.singleton=permit.singleton
                    WHERE permit.epoch=? AND clock.scope=? AND (runs.trial=0 OR armed=1))""",
                (
                    reading.result.value,
                    ",".join(map(str, reading.values)) or None,
                    request,
                    self._epoch,
                    self._epoch,
                    self._scope,
                ),
            ).rowcount
            if updated and reading.result is not EXPECTED[probe]:
                self._disable(db)
        return self.get(request)

    def get(self, request: int) -> Entry | None:
        _key(request)
        row = self._db.execute("SELECT * FROM runs WHERE number=?", (request,)).fetchone()
        return _entry(row) if row else None

    def journal(self) -> tuple[Entry, ...]:
        return tuple(_entry(r) for r in self._db.execute("SELECT * FROM runs ORDER BY number"))
