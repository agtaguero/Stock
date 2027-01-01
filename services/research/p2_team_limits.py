"""The 2.6 synthetic day. Account for calls and independent channel units atomically.

A number and its owner come from the fixed rehearsal roster, never from a
message. No connection to cloud accounts, local models, cash or broker orders.
"""

import sqlite3
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import override

from .p2_catalog import natural
from .p2_reservations import Book, Step, Ticket
from .p2_routing import Profile, Role, preview
from .pilot_cloud import Blocked
from .pilot_resources import DAILY_TOTAL, FIXED_ALLOWANCES, INSTITUTION_SLOTS, Owner

# EPOCH is 08:00 in Shanghai. Do not give this roster a second day of calls.
CLOSE = 16 * 3600
FLEXIBLE = DAILY_TOTAL - sum(n for _, n in FIXED_ALLOWANCES)
_OWNERS: dict[Role, Owner] = {
    "director": "institution",
    "risk-review": "institution",
    "A": "A",
    "A-counter": "A",
    "B": "B",
    "B-counter": "B",
    "C": "C",
    "C-counter": "C",
    "D": "D",
    "D-counter": "D",
    # Only the ordinary sorting jobs in this particular fixture belong to E.
    "sort": "E",
}


@dataclass(frozen=True, slots=True)
class Account:
    owner: Owner
    allowance: int
    queued: int
    sending: int
    unknown: int
    settled: int
    disabled: bool

    @property
    def available(self) -> int:
        if self.disabled:
            return 0
        return self.allowance - self.queued - self.sending - self.unknown - self.settled


@dataclass(frozen=True, slots=True)
class Balance:
    unallocated: int
    accounts: tuple[Account, ...]

    @property
    def occupied(self) -> int:
        return sum(a.sending + a.unknown for a in self.accounts)


class TeamBook(Book):
    """Separate database for one frozen roster. The call rows are the only usage ledger."""

    _name = "p2-test-team-day.sqlite"
    _app_id = 0x54444C31
    _tables = {
        **Book._tables,
        "allocation": """CREATE TABLE allocation (
            id INTEGER PRIMARY KEY CHECK(id=1),
            granted INTEGER NOT NULL CHECK(granted>=0),
            disabled INTEGER NOT NULL CHECK(disabled IN (0,1))) STRICT""",
    }

    def __init__(self, folder: Path, roster: tuple[Step, ...]):
        if type(roster) is not tuple or not 0 < len(roster) <= 1024:
            raise Blocked("请先固定当天的任务")
        owners: dict[int, Owner] = {}
        for s in roster:
            if type(s) is not Step or s.job.role not in _OWNERS or s.job.due > CLOSE:
                raise Blocked("当日团队和时限必须预先登记")
            owner = _OWNERS[s.job.role]
            if s.job.controlled != (owner in ("A", "B", "C")):
                raise Blocked("三队对照不得换组")
            owners[s.job.number] = owner
        self._owners = owners
        super().__init__(folder, roster)

    @staticmethod
    def _grant(db: sqlite3.Connection) -> tuple[int, bool]:
        row = db.execute("SELECT granted,disabled FROM allocation").fetchone()
        return (row[0], bool(row[1])) if row is not None else (0, False)

    def grant_e(self, calls: int, now: int) -> bool:
        """One grant per roster. Repeating it cannot replenish the original allowance."""
        if not natural(calls, 1, FLEXIBLE):
            raise Blocked("申请次数超出机动额度")
        with self._transaction(now) as db:
            old, off = self._grant(db)
            stopped = db.execute("SELECT stopped FROM roster").fetchone()[0]
            if off or stopped or now >= CLOSE or old not in (0, calls):
                raise Blocked("当天分配不可修改或已停用")
            if old:
                return False
            db.execute("INSERT INTO allocation VALUES(1,?,0)", (calls,))
            return True

    def stop_e(self, now: int) -> None:
        with self._transaction(now) as db:
            db.execute("""INSERT INTO allocation VALUES(1,0,1)
                          ON CONFLICT(id) DO UPDATE SET disabled=1""")
            db.executemany(
                """UPDATE calls SET stage=CASE WHEN stage='sent' THEN 'unknown' ELSE 'released' END,
                 reason='stop_e' WHERE number=? AND stage IN ('sent','reserved')""",
                [(n,) for n, owner in self._owners.items() if owner == "E"],
            )

    def _balance(self, db: sqlite3.Connection, now: int) -> Balance:
        granted, off = self._grant(db)
        closed = now >= CLOSE or bool(db.execute("SELECT stopped FROM roster").fetchone()[0])
        counts = Counter(
            (self._owners[n], stage)
            for n, stage in db.execute(
                "SELECT number,stage FROM calls WHERE stage NOT IN ('released','refused')"
            )
        )
        allowances: dict[Owner, int] = dict(FIXED_ALLOWANCES)
        allowances["E"] = granted
        return Balance(
            FLEXIBLE - granted,
            tuple(
                Account(
                    owner,
                    limit,
                    counts[owner, "reserved"],
                    counts[owner, "sent"],
                    counts[owner, "unknown"],
                    counts[owner, "settled"],
                    closed or (owner == "E" and off),
                )
                for owner, limit in allowances.items()
            ),
        )

    def balance(self, now: int) -> Balance:
        with self._transaction(now) as db:
            return self._balance(db, now)

    @override
    def _reserve(
        self,
        db: sqlite3.Connection,
        numbers: tuple[int, ...],
        profiles: tuple[Profile, ...],
        now: int,
    ) -> tuple[int, ...]:
        if now >= CLOSE:
            raise Blocked("当天结束，只能核对原账")
        # Only take the ordering from the batch. A refused daily request must
        # not reduce the service window used by a later, still eligible job.
        seen = {n for (n,) in db.execute("SELECT number FROM calls")}
        jobs = tuple(self._jobs[n] for n in set(numbers) - seen)
        order = preview(jobs, profiles, now)
        admitted = []
        balances = {a.owner: a for a in self._balance(db, now).accounts}
        for choice in order.choices:
            n = choice.job.number
            a = balances[self._owners[n]]
            if a.available <= 0:
                why = (
                    "day_stopped"
                    if a.disabled
                    else "day_unassigned"
                    if not a.allowance
                    else "day_limit"
                )
                db.execute(
                    """INSERT INTO calls(number,provider,accepted,stage,reason,units)
                              VALUES (?,?,?,'refused',?,0)""",
                    (n, choice.job.scope.provider, now, why),
                )
                continue
            # Re-read actual rows after a successful booking. The director
            # may also have released deferrable waiting work in another team.
            if super()._reserve(db, (n,), profiles, now):
                admitted.append(n)
                balances = {a.owner: a for a in self._balance(db, now).accounts}
        return tuple(admitted)

    @override
    def _claim(
        self, db: sqlite3.Connection, number: int, profiles: tuple[Profile, ...], now: int
    ) -> Ticket | None:
        # Cross-route requests use transaction order. Within one provider,
        # keep the frozen priority, entitlement recheck and slot limit.
        if now >= CLOSE or self._balance(db, now).occupied >= INSTITUTION_SLOTS:
            return None
        return super()._claim(db, number, profiles, now)
