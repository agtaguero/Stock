"""A closed year-end rehearsal. No clients, credentials, personal stores or order paths.

Every simulated fee is a counterfactual attached to a fixture reading. The checked
cloud profiles still require zero incremental spend. A late reading can settle
that projection, never grant a new call, sign for a manager or revive a claim.
"""

import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Literal, Self, override

from packages.contracts.pilot_research import CloudProvider
from packages.contracts.research import Permissions, ResearchOptions
from services.market.instruments import SHANGHAI

from .p2_catalog import Listing, Scope, Snapshot, natural
from .p2_reconcile import (
    EXPECTED,
    Acknowledgement,
    Permission,
    _number,
    _Register,
    _roster,
)
from .p2_reservations import EPOCH, PROVIDERS, Reading, Step, Ticket
from .p2_routing import Assessment, Profile, Role, preview
from .pilot_cloud import SYNTHETIC, Blocked
from .pilot_protocol import MODELS, Stage
from .policy import Candidate, Channel, Quota

# All seconds are offsets from the same UTC epoch as the existing quota book.
MIDNIGHT = int((datetime(2027, 1, 1, tzinfo=SHANGHAI) - EPOCH).total_seconds())
USE = MIDNIGHT + 2
CAP = 500
MAXIMA = (0, 0, 60, 200, 40, 150)  # tool and verdict per channel, in simulated fen
ROLES: dict[CloudProvider, Role] = {
    "openai": "B",
    "deepseek": "B-counter",
    "qwen": "D-counter",
}
type Policy = Literal["valid", "revoked", "expired", "stopped"]
POLICIES: tuple[Policy, ...] = ("valid", "revoked", "expired", "stopped")


def _roster_for(policy: Policy) -> tuple[Step, ...]:
    if type(policy) is not str or policy not in POLICIES:
        raise Blocked("演练许可情景无效")
    # Pin policy to the book. Reopening with different settings must fail.
    return tuple(
        replace(
            step,
            plan=3,
            snapshot=1 + POLICIES.index(policy),
            job=replace(step.job, due=USE + 1, role=ROLES[step.job.scope.provider]),
        )
        for step in _roster()
    )


def _control(provider: CloudProvider, policy: Policy) -> Permission:
    scope = Scope(provider, 1, 1, "local", 1, 1)
    recipient = "subscription" if provider == "openai" else "independent"
    options = ResearchOptions(
        recipient=recipient, permissions=Permissions(research=True, send=True)
    )
    model = MODELS[provider]
    candidate = Candidate(
        recipient,
        model,
        "R1",
        frozenset({"usage", "evidence", "structured", "readonly-tool"}),
        frozenset({"local"}),
        False,
    )
    entry = Listing(model, "Synthetic", True, True, True)
    start = MIDNIGHT - 30
    # A directory claiming C capability on this route must not override the role policy.
    roles: frozenset[Role] = frozenset({ROLES[provider], "C"})
    proof = Assessment(scope, entry, candidate, roles, start, USE + 60)
    profile = Profile(
        scope,
        scope,
        USE if policy == "expired" and provider == "qwen" else USE + 60,
        options,
        Channel(True, True, "local", False, Quota(16, 3, 1), Quota(21, 8, 1)),
        Snapshot(scope, 1, start, start, (entry,), True),
        (proof,),
        True,
    )
    return Permission(profile, (SYNTHETIC,))


def c_refused() -> bool:
    job = replace(_roster_for("valid")[0].job, role="C")
    profile = _control("openai", "valid").profile
    check = preview((job,), (profile,), MIDNIGHT - 12).choices[0]
    return check.reason == "policy" and check.pin is None


@dataclass(frozen=True, slots=True)
class Bill:
    reading: Reading
    fen: int

    def __post_init__(self) -> None:
        if type(self.reading) is not Reading or not natural(self.fen, 0, 1_000_000):
            raise Blocked("合成计量与金额必须齐备")
        if self.reading.ticket.scope.provider == "openai" and self.fen:
            raise Blocked("套餐不接受新增金额")


@dataclass(frozen=True, slots=True)
class Balance:
    december: int
    january: int
    held: int
    seats: int
    units: int
    settled_units: int
    b_calls: int
    d_calls: int
    new_calls: int
    excess: int

    @property
    def remaining(self) -> int:
        return max(0, CAP - self.january - self.held)


@dataclass(frozen=True, slots=True)
class Eligibility:
    analyst: bool
    counter: bool
    independent: bool

    @property
    def manager(self) -> bool:
        return self.analyst and self.counter


class _BoundaryBook(_Register):
    _name = "p2-test-cloud-boundaries.sqlite"
    _app_id = 0x43424E31
    _tables = {
        **_Register._tables,
        "takeover": """CREATE TABLE takeover(
          id INTEGER PRIMARY KEY CHECK(id=1),
          checked INTEGER NOT NULL CHECK(checked IN (0,1))) STRICT""",
        "costs": """CREATE TABLE costs(
          number INTEGER PRIMARY KEY REFERENCES calls(number),
          maximum INTEGER NOT NULL CHECK(maximum>=0),
          actual_fen INTEGER CHECK(actual_fen>=0)) STRICT""",
    }

    def interrupted(self) -> bool:
        return bool(
            self._db.execute(
                "SELECT EXISTS(SELECT 1 FROM calls) AND NOT EXISTS(SELECT 1 FROM takeover)"
            ).fetchone()[0]
        )

    @override
    def _recover(self, db: sqlite3.Connection) -> None:
        super()._recover(db)
        db.execute("INSERT OR IGNORE INTO takeover VALUES(1,0)")

    def recheck(self, policy: Policy) -> None:
        with self._transaction(USE - 1) as db:
            row = db.execute("SELECT checked FROM takeover").fetchone()
            if not row:
                raise Blocked("尚未接管原账")
            if row[0]:
                return
            if policy == "revoked":
                self.lock(db, "openai", "revoked")
            elif policy == "stopped":
                db.execute("UPDATE roster SET stopped=1")
                for provider in PROVIDERS:
                    self.lock(db, provider, "stopped")
            db.execute("UPDATE takeover SET checked=1")

    def require_check(self) -> None:
        with self._transaction(USE) as db:
            if not db.execute("SELECT 1 FROM takeover WHERE checked=1").fetchone():
                raise Blocked("接管和许可重查未完成")

    @override
    def _claim(
        self, db: sqlite3.Connection, number: int, profiles: tuple[Profile, ...], now: int
    ) -> Ticket | None:
        # _Register.issue also binds the exact request in this transaction.
        maximum = MAXIMA[number - 1]
        current = self._balance(db, now)
        if maximum and (current.excess or maximum + current.december + current.held > CAP):
            raise Blocked("合成费用预占超限")
        ticket = super()._claim(db, number, profiles, now)
        if ticket:
            db.execute("INSERT INTO costs VALUES(?,?,NULL)", (number, maximum))
        return ticket

    def reconcile(self, bill: Bill, now: int) -> Acknowledgement:
        if type(bill) is not Bill:
            raise Blocked("计量和试算费用须同次提交")
        reading = bill.reading
        ticket = reading.ticket
        with self._transaction(now) as db:
            call = self.bound(db, ticket)
            record = db.execute("SELECT * FROM costs WHERE number=?", (ticket.number,)).fetchone()
            if not record:
                raise Blocked("缺少原始预留")
            if call["stage"] == "settled" and record["actual_fen"] != bill.fen:
                self.lock(db, ticket.scope.provider, "bill-conflict")
                return "conflict"
            try:
                added = self._settle(db, reading, now)
            except Blocked:
                self.lock(db, ticket.scope.provider, "meter-conflict")
                return "conflict"
            if not added:
                return "duplicate"
            db.execute("UPDATE costs SET actual_fen=? WHERE number=?", (bill.fen, ticket.number))
            if bill.fen > record["maximum"]:
                self.lock(db, ticket.scope.provider, "cost-overrun")
            return "recorded"

    def _balance(self, db: sqlite3.Connection, now: int) -> Balance:
        # The clock spans two dates. The original roster can only dispatch
        # on the first one. A late settlement cannot change the handoff time.
        dec = jan = held = excess = old_b = old_d = new = unresolved = 0
        for row in db.execute(
            """SELECT number,sent,stage,maximum,actual_fen FROM calls LEFT JOIN costs USING(number)
               WHERE operation IS NOT NULL"""
        ):
            old = row["sent"] < MIDNIGHT
            d = self._jobs[row["number"]].role == "D-counter"
            old_b += int(old and not d)
            old_d += int(old and d)
            new += int(not old)
            actual = row["actual_fen"]
            if row["maximum"] is None or (actual is None) != (row["stage"] != "settled"):
                raise Blocked("费用和计量的提交状态不一致")
            if actual is None:
                held += row["maximum"]
                unresolved += 1
            else:
                dec += actual if old else 0
                jan += 0 if old else actual
                excess += max(0, actual - row["maximum"])
        usage = [self._usage(db, provider, now) for provider in PROVIDERS]
        seats = sum(u.slots for u in usage)
        if seats != unresolved:
            raise Blocked("用量与并发预占不一致")
        return Balance(
            dec,
            jan,
            held,
            seats,
            sum(u.held for u in usage),
            sum(u.weekly_spent for u in usage),
            old_b,
            old_d,
            new,
            excess,
        )

    def balance(self, now: int) -> Balance:
        with self._transaction(now) as db:
            return self._balance(db, now)

    def decision(self, now: int) -> Eligibility:
        with self._transaction(now) as db:

            def qualified(p: CloudProvider) -> bool:
                number = _number(p, "verdict")
                row = db.execute(
                    """SELECT c.stage,p.verified,p.origin,p.committed,m.actual_fen
                       FROM calls c JOIN proofs p USING(number) JOIN costs m USING(number)
                       WHERE c.number=?""",
                    (number,),
                ).fetchone()
                return bool(
                    row
                    and row["origin"] == self._scope
                    and row["committed"] == USE
                    and row["verified"] == 1
                    and row["stage"] == "settled"
                    and row["actual_fen"] is not None
                    and self.result(db, number) == EXPECTED
                    and not self._usage(db, p, now).frozen
                )

            return Eligibility(*(qualified(p) for p in PROVIDERS))


class BoundaryStudy:
    """A single offline roster. No API to supply a route, identity, fee cap or permission."""

    def __init__(self, folder: Path, policy: Policy):
        self._book = _BoundaryBook(folder, _roster_for(policy))
        self._policy: Policy = policy
        # New connections to an interrupted roster may not file receipts before
        # the takeover transaction has marked every unresolved call unusable.
        self._needs_recovery = self._book.interrupted()

    def _require_writer(self) -> None:
        if self._needs_recovery:
            raise Blocked("重开旧批须先接管，不得抢先补入回执")

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc) -> None:
        self._book.__exit__(*exc)

    def issue(self, provider: CloudProvider, stage: Stage, now: int) -> Ticket | None:
        self._require_writer()
        number = _number(provider, stage)
        if not natural(now, MIDNIGHT - 20, MIDNIGHT - 1):
            raise Blocked("本批仅允许原日交接")
        return self._book.issue(number, _control(provider, self._policy), now)

    def receive(self, ticket: Ticket, chunks: Iterable[bytes], now: int) -> Acknowledgement:
        self._require_writer()
        return self._book.receive(ticket, chunks, now)

    def meter(self, bill: Bill, now: int) -> Acknowledgement:
        self._require_writer()
        return self._book.reconcile(bill, now)

    def tool(self, provider: CloudProvider, now: int) -> bool:
        self._require_writer()
        number = _number(provider, "tool")
        if not natural(now, MIDNIGHT - 20, MIDNIGHT - 1):
            raise Blocked("本批工具仅在原日执行")
        return self._book.commit(number, _control(provider, self._policy), now)

    def recover(self, now: int) -> None:
        if not natural(now, MIDNIGHT, MIDNIGHT):
            raise Blocked("接管时点无效")
        self._book.recover(now)
        self._needs_recovery = False

    def recheck(self) -> None:
        self._book.recheck(self._policy)

    def restore(self, folder: Path) -> None:
        self._book.restore(folder)

    def balance(self, now: int) -> Balance:
        return self._book.balance(now)

    def review(self) -> Eligibility:
        self._book.require_check()
        for provider in PROVIDERS:
            control = _control(provider, self._policy)
            self._book.commit(_number(provider, "verdict"), control, USE)
        return self.decision(USE)

    def decision(self, now: int) -> Eligibility:
        return self._book.decision(now)
