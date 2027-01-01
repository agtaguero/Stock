"""A synthetic B research handoff. Fixed tool, roles, files and clock.

The research stores prove completion and accounting only. A separate manager
action is required for a fictional filing. There is no account or order path.
"""

import sqlite3
from dataclasses import dataclass, replace
from datetime import timedelta
from pathlib import Path
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.simulation.p2_allocation import Target

from .p2_committee import clock
from .p2_director import Checks, Filing, Version, Window
from .p2_reconcile import EXPECTED, Permission, Review, _number, _Register, _roster
from .p2_reservations import Step
from .p2_routing import Role
from .pilot_cloud import Blocked
from .pilot_teams import Board, Seat

T1 = 160
T2 = 280
USE = 281
WAIT = 1
CYCLE = Window(clock(5, "freeze"), clock(5, "publish"), clock(5, "director"), clock(6, "open"))
KEEP = Target((500, 0, 1200, 1000, 0), 7300)
CASH = Target((0,) * 5, 10000)
type Aim = Literal["cash", "renew"]
type Response = Literal["signed", "closed", "other", "unsigned", "waiting", "blocked", "sealed"]
JOBS: tuple[tuple[CloudProvider, Role], ...] = (
    ("openai", "B"),
    ("deepseek", "B-counter"),
    ("qwen", "comparison"),
)


def _assignments() -> tuple[Step, ...]:
    roles = dict(JOBS)
    return tuple(
        replace(s, plan=2, job=replace(s.job, role=roles[s.job.scope.provider])) for s in _roster()
    )


@dataclass(frozen=True, slots=True)
class Published:
    aim: Aim | None
    at: int | None
    # Endorsement can exist but be barred at use. Never silently fall back on revocation.
    stopped: bool
    withdrawn: bool


def _seat(manager: Seat) -> None:
    if type(manager) is not Seat or (manager.team, manager.term, manager.provider) != (
        "B",
        "B-1",
        "openai",
    ):
        raise Blocked("本轮仅供固定 B 队演练席位")


class _BRegister(_Register):
    _name = "p2-test-deadline.sqlite"
    _app_id = 0x42524331
    _tables = {
        **_Register._tables,
        "endorsement": """CREATE TABLE endorsement(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      origin TEXT NOT NULL, aim TEXT NOT NULL CHECK(aim IN ('cash','renew')),
      entered INTEGER NOT NULL CHECK(entered>=0 AND entered<160),
      analyst INTEGER NOT NULL, counter INTEGER NOT NULL,
      CHECK(entered>analyst AND entered>counter)) STRICT""",
    }

    def _ready(self, db: sqlite3.Connection, provider: CloudProvider) -> int | None:
        last = _number(provider, "verdict")
        row = db.execute(
            """SELECT p.committed FROM proofs p JOIN calls c USING(number)
           WHERE p.number=? AND p.origin=? AND c.stage='settled' AND p.verified=1
           AND p.committed IS NOT NULL AND c.provider=?""",
            (last, self._scope, provider),
        ).fetchone()
        if row is None or self.result(db, last) != EXPECTED:
            return None
        return row["committed"]

    def _permitted(
        self, db: sqlite3.Connection, analyst: Permission, counter: Permission, now: int
    ) -> bool:
        valid = True
        for (provider, _), control in zip(JOBS[:2], (analyst, counter), strict=True):
            job = self._jobs[_number(provider, "verdict")]
            if not self.allowed(db, job, control, now, apply=True):
                valid = False
        return valid

    def endorse(
        self, authorized: bool, aim: Aim | None, analyst: Permission, counter: Permission, now: int
    ) -> Response:
        with self._transaction(now) as db:
            if not authorized:
                return "other"
            if self._usage(db, "openai", now).frozen or self._usage(db, "deepseek", now).frozen:
                return "blocked"
            if db.execute("SELECT 1 FROM endorsement").fetchone():
                return "sealed"
            if now >= T1:
                return "closed"
            if aim is None:
                return "unsigned"
            if type(aim) is not str or aim not in ("cash", "renew"):
                raise Blocked("必须由本轮席位明确指定已登记的目标")
            a = self._ready(db, "openai")
            b = self._ready(db, "deepseek")
            if a is None or b is None or max(a, b) + WAIT > now:
                return "waiting"
            if not self._permitted(db, analyst, counter, now):
                return "blocked"
            db.execute("INSERT INTO endorsement VALUES(1,?,?,?,?,?)", (self._scope, aim, now, a, b))
            return "signed"

    def publish(
        self,
        manager: Seat,
        window: Window,
        now: int,
        controls: tuple[Permission, Permission] | None = None,
    ) -> Published:
        if now < T1:
            with self._transaction(now):
                pass
            raise PermissionError("须等团队窗口关闭才能核对封存")
        with self._transaction(now) as db:
            stopped = bool(db.execute("SELECT stopped FROM roster").fetchone()[0])
            if controls is not None and not stopped:
                self._permitted(db, *controls, now)
            withdrawn = bool(
                db.execute(
                    "SELECT 1 FROM frozen WHERE provider IN ('openai','deepseek')"
                ).fetchone()
            )
            row = db.execute("SELECT * FROM endorsement WHERE origin=?", (self._scope,)).fetchone()
            if row is None:
                return Published(None, None, stopped, withdrawn)
            if (
                self._ready(db, "openai") != row["analyst"]
                or self._ready(db, "deepseek") != row["counter"]
            ):
                return Published(None, None, stopped, True)
            # Reconstruct the original event order, not an action by a new seat.
            board = Board((manager,), cutoff=window.freeze)
            if board.deadline != window.team:
                raise Blocked("团队封存窗口不符")
            begin = window.team - timedelta(seconds=T1)
            board.advance(begin + timedelta(seconds=row["counter"]))
            board.challenge(manager, "独立复核六例，成本后落后原基准")
            board.advance(begin + timedelta(seconds=row["entered"]))
            board.seal(manager, row["aim"])
            board.advance(window.team)
            record = board.publish()["B"]
            if record is None or record.decision != row["aim"]:
                raise Blocked("封存记录不完整")
            return Published(row["aim"], row["entered"], stopped, withdrawn)


class TeamReview(Review):
    """A separate roster, separate storage and fixed appointment for this rehearsal."""

    def __init__(self, folder: Path, manager: Seat):
        _seat(manager)
        self._manager = manager
        self._book = _BRegister(folder, _assignments())
        self._ledger = self._book

    def sign(
        self, actor: Seat, aim: Aim | None, analyst: Permission, counter: Permission, now: int
    ) -> Response:
        return self._book.endorse(actor is self._manager, aim, analyst, counter, now)

    def publish(self, now: int) -> Published:
        return self._book.publish(self._manager, CYCLE, now)

    def handover(
        self,
        checks: Checks,
        old: Version | None,
        now: int,
        *,
        analyst: Permission,
        counter: Permission,
    ) -> tuple[Published, Filing, Checks]:
        """Single use-time read of the seal and withdrawals. No external seal as input."""
        if now != USE or type(now) is not int:
            raise PermissionError("只在本次登记的总监截止后一秒核验")
        a, b, c = checks.seats
        if b.seat is not self._manager:
            raise PermissionError("未指定本轮签署席位")
        report = self._book.publish(self._manager, CYCLE, now, (analyst, counter))
        if report.withdrawn:
            checks = replace(checks, seats=(a, replace(b, permitted=False), c))
        if report.stopped:
            checks = replace(checks, stopped=True)
        current: Version | Literal["timeout"] = "timeout"
        if report.at is not None and report.aim is not None:
            current = Version(
                self._manager,
                2,
                CYCLE,
                CYCLE.team + timedelta(seconds=report.at - T1),
                CYCLE.next_print,
                CASH if report.aim == "cash" else KEEP,
            )
        return report, Filing(old, current), checks
