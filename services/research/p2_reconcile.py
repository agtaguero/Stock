"""Bind a synthetic B-SIX stream and a separate meter to the same durable handoff.

Only local fixtures. No transport, endpoints, credentials or external effects.
A verified conclusion here means that the negative research result matched.
"""

import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Literal, Self

from packages.contracts.pilot_research import CloudProvider
from services.quant.pilot_study import WINDOWS, Return, replicate, require_fixture

from .model_protocol import ProbeError
from .p2_catalog import Scope, natural
from .p2_reservations import PROVIDERS, Book, Reading, Step, Ticket
from .p2_routing import Job, Pin, Profile, preview
from .p2_tool_stream import stream_body, stream_receipt
from .pilot_cloud import CLAIMS, FIELDS, SYNTHETIC, Blocked
from .pilot_protocol import MODELS, Stage, parse, request, verify_tool, verify_verdict
from .policy import Material, permitted

DEADLINE = 300
EXPECTED = Return(560, 140, 500)
type Acknowledgement = Literal["recorded", "duplicate", "conflict", "incomplete", "invalid"]


@dataclass(frozen=True, slots=True)
class Permission:
    profile: Profile
    materials: tuple[Material, ...]


@dataclass(frozen=True, slots=True)
class State:
    calls: int
    tokens: int
    streams: int
    meters: int
    held: int
    short: int
    weekly: int
    slots: int
    tools: int
    conclusions: int
    closed: str | None
    usable: bool


def _number(provider: CloudProvider, stage: Stage) -> int:
    if (
        type(provider) is not str
        or provider not in PROVIDERS
        or type(stage) is not str
        or stage not in ("tool", "verdict")
    ):
        raise Blocked("未知通道或步骤")
    return 2 * PROVIDERS.index(provider) + (1 if stage == "tool" else 2)


def _roster() -> tuple[Step, ...]:
    # The pin is identical to the model identifier in the corresponding fake wire format.
    steps = []
    for i, provider in enumerate(PROVIDERS, 1):
        scope = Scope(provider, 1, 1, "local", 1, 1)
        for ordinal, fields in enumerate((frozenset({"sample"}), FIELDS), 1):
            job = Job(
                2 * i - 2 + ordinal,
                "comparison",
                scope,
                (Pin(MODELS[provider], "R1"),),
                DEADLINE,
                2,
                (SYNTHETIC,),
                fields,
                True,
            )
            steps.append(Step(1, 1, 1, i, 1, ordinal, job))
    return tuple(steps)


def comparison_body(provider: CloudProvider, result: Return | None) -> bytes:
    """The exact UTF-8 test body sealed at handoff, without any transport fields."""
    return stream_body(provider, request(provider, result)).encode("utf-8")


def _request_id(provider: CloudProvider, result: Return | None) -> bytes:
    return sha256(comparison_body(provider, result)).digest()


class _ProofBook(Book):
    """Shared request binding and separate metering for closed synthetic studies."""

    _tables = {
        **Book._tables,
        "proofs": """CREATE TABLE proofs(
            number INTEGER PRIMARY KEY REFERENCES calls(number),
            origin TEXT NOT NULL, request_id BLOB NOT NULL,
            reply BLOB, tokens INTEGER, verified INTEGER, received INTEGER,
            committed INTEGER, gross INTEGER, cost INTEGER, benchmark INTEGER,
            CHECK (verified IS NULL OR verified IN (0,1)),
            CHECK (committed IS NULL OR (committed>=received AND verified=1))
        ) STRICT""",
    }

    @staticmethod
    def lock(db: sqlite3.Connection, provider: CloudProvider, reason: str) -> None:
        db.execute("INSERT OR IGNORE INTO frozen VALUES(?,?)", (provider, reason))
        db.execute(
            "UPDATE calls SET stage='unknown',reason=? WHERE provider=? AND stage='sent'",
            (reason, provider),
        )
        db.execute(
            "UPDATE calls SET stage='released',reason=? WHERE provider=? AND stage='reserved'",
            (reason, provider),
        )

    def _recover(self, db: sqlite3.Connection) -> None:
        # Decide using what was durable *at takeover*. A later bill never
        # retroactively makes an interrupted step eligible.
        unfinished = db.execute("""SELECT DISTINCT c.provider FROM calls c
            LEFT JOIN proofs p USING(number) WHERE c.operation IS NOT NULL
            AND (c.stage!='settled' OR p.verified IS NOT 1)""").fetchall()
        super()._recover(db)
        for row in unfinished:
            self.lock(db, row[0], "restart")

    def bound(self, db: sqlite3.Connection, ticket: Ticket) -> sqlite3.Row:
        if (
            type(ticket) is not Ticket
            or not natural(ticket.number, 1)
            or ticket.number not in self._jobs
            or not natural(ticket.sent)
        ):
            raise Blocked("交接信息无效")
        row = db.execute(
            """SELECT c.*,p.origin,p.reply,p.verified,p.committed
            FROM calls c JOIN proofs p USING(number) WHERE number=?""",
            (ticket.number,),
        ).fetchone()
        job = self._jobs[ticket.number]
        if (
            not row
            or ticket.copy != self._scope
            or ticket.copy != row["origin"]
            or type(ticket.operation) is not str
            or ticket.operation != row["operation"]
            or ticket.sent != row["sent"]
            or ticket.scope != job.scope
            or ticket.pin != Pin(row["pin"], row["edition"])
            or ticket.pin != job.approved[0]
        ):
            raise Blocked("凭证不属于这一份申请")
        return row

    def account(self, reading: Reading, now: int) -> Acknowledgement:
        if type(reading) is not Reading:
            raise Blocked("用量凭证格式无效")
        with self._transaction(now) as db:
            self.bound(db, reading.ticket)
            try:
                return "recorded" if self._settle(db, reading, now) else "duplicate"
            except Blocked:
                self.lock(db, reading.ticket.scope.provider, "meter-conflict")
                return "conflict"


class _Register(_ProofBook):
    # Dedicated database. Never opens, migrates or sends from a personal library.
    _name = "p2-test-dual-receipts.sqlite"
    _app_id = 0x52564D31

    def allowed(
        self, db: sqlite3.Connection, job: Job, control: Permission, now: int, *, apply: bool
    ) -> bool:
        provider = job.scope.provider
        if self._usage(db, provider, now).frozen:
            return False
        if (
            type(control) is not Permission
            or type(control.profile) is not Profile
            or control.materials != job.materials
        ):
            self.lock(db, provider, "material")
            return False
        second = job.number % 2 == 0
        purpose = (
            ("adopt" if second else "calculate") if apply else ("followup" if second else "send")
        )
        fields = (CLAIMS if second else FIELDS) if apply else job.fields
        if not permitted(control.materials, purpose, now, fields):
            self.lock(db, provider, "material")
            return False
        choice = preview((job,), (control.profile,), now).choices[0]
        if choice.pin != job.approved[0]:
            self.lock(db, provider, choice.reason)
            return False
        return True

    @staticmethod
    def result(db: sqlite3.Connection, number: int) -> Return | None:
        row = db.execute(
            """SELECT gross,cost,benchmark FROM proofs
            WHERE number=? AND committed IS NOT NULL AND verified=1""",
            (number,),
        ).fetchone()
        return Return(*row) if row else None

    def issue(self, n: int, control: Permission, now: int) -> Ticket | None:
        job = self._jobs[n]
        with self._transaction(now) as db:
            if db.execute("SELECT 1 FROM calls WHERE number=?", (n,)).fetchone():
                return None
            prior = None
            if n % 2 == 0:
                prior = self.result(db, n - 1)
                if prior != EXPECTED:
                    return None
                old = db.execute(
                    "SELECT request_id FROM proofs WHERE number=?", (n - 1,)
                ).fetchone()
                if old[0] != _request_id(job.scope.provider, None):
                    self.lock(db, job.scope.provider, "protocol")
                    return None
            if not self.allowed(db, job, control, now, apply=False):
                return None
            pool = (control.profile,)
            if self._reserve(db, (n,), pool, now) != (n,):
                row = db.execute("SELECT reason FROM calls WHERE number=?", (n,)).fetchone()
                self.lock(db, job.scope.provider, row["reason"])
                return None
            ticket = self._claim(db, n, pool, now)
            if ticket is None:
                self.lock(db, job.scope.provider, "handoff")
                return None
            db.execute(
                "INSERT INTO proofs(number,origin,request_id) VALUES(?,?,?)",
                (n, ticket.copy, _request_id(job.scope.provider, prior)),
            )
            return ticket

    def receive(self, ticket: Ticket, chunks: Iterable[bytes], now: int) -> Acknowledgement:
        # Do not hold the sqlite write lock while waiting for a stream.
        # The same copy, caller and clock are checked again in the write transaction.
        self.bound(self._db, ticket)
        provider = ticket.scope.provider
        stage: Stage = "tool" if ticket.number % 2 else "verdict"
        try:
            wire, stamp = stream_receipt(provider, stage, chunks)
            packet = parse(provider, stage, wire)
        except (OSError, ValueError, RecursionError):
            with self._transaction(now) as db:
                self.bound(db, ticket)
                self.lock(db, provider, "interrupted")
            return "incomplete"
        digest = sha256(sha256(wire).digest() + stamp).digest()
        with self._transaction(now) as db:
            row = self.bound(db, ticket)
            if row["reply"] is not None:
                if row["reply"] == digest:
                    return "duplicate"
                self.lock(db, provider, "stream-conflict")
                return "conflict"
            valid = True
            try:
                if stage == "tool":
                    verify_tool(provider, packet)
                else:
                    result = self.result(db, ticket.number - 1)
                    if result is None or result != EXPECTED:
                        raise Blocked("缺少已提交的复算")
                    verify_verdict(packet, result)
            except (Blocked, ProbeError):
                self.lock(db, provider, "invalid")
                valid = False
            db.execute(
                """UPDATE proofs SET reply=?,tokens=?,verified=?,received=? WHERE number=?""",
                (digest, packet.tokens, int(valid), now, ticket.number),
            )
            return "recorded" if valid else "invalid"

    def commit(self, n: int, control: Permission, now: int) -> bool:
        job = self._jobs[n]
        with self._transaction(now) as db:
            row = db.execute(
                """SELECT c.stage,p.* FROM calls c JOIN proofs p USING(number)
                 WHERE number=?""",
                (n,),
            ).fetchone()
            if not row or row["committed"] is not None:
                return False
            if row["origin"] != self._scope or not self.allowed(db, job, control, now, apply=True):
                return False
            if row["stage"] != "settled" or row["verified"] != 1:
                return False
            prior = None if n % 2 else self.result(db, n - 1)
            if row["request_id"] != _request_id(job.scope.provider, prior):
                self.lock(db, job.scope.provider, "protocol")
                return False
            if n % 2:
                require_fixture(WINDOWS)
                result = replicate(WINDOWS)
            else:
                result = prior
            if result is None or result != EXPECTED:
                self.lock(db, job.scope.provider, "mismatch")
                return False
            db.execute(
                """UPDATE proofs SET committed=?,gross=?,cost=?,benchmark=? WHERE number=?""",
                (now, result.gross, result.cost, result.benchmark, n),
            )
            return True

    def state(self, provider: CloudProvider, now: int) -> State:
        _number(provider, "tool")
        with self._transaction(now) as db:
            quota = self._usage(db, provider, now)
            rows = db.execute(
                """SELECT c.number,c.stage,p.tokens,p.committed FROM calls c
                JOIN proofs p USING(number) WHERE c.provider=?""",
                (provider,),
            ).fetchall()
            locked = db.execute(
                "SELECT reason FROM frozen WHERE provider=?", (provider,)
            ).fetchone()
            closed = locked[0] if locked else "stopped" if quota.frozen else None
            tools = sum(r["number"] % 2 == 1 and r["committed"] is not None for r in rows)
            verdicts = sum(r["number"] % 2 == 0 and r["committed"] is not None for r in rows)
            return State(
                len(rows),
                sum(r["tokens"] or 0 for r in rows),
                sum(r["tokens"] is not None for r in rows),
                sum(r["stage"] == "settled" for r in rows),
                quota.held,
                quota.short_spent,
                quota.weekly_spent,
                quota.slots,
                tools,
                verdicts,
                closed,
                verdicts == 1 and closed is None,
            )


class Review:
    """The only public operations on the isolated, non-executable stream fixture."""

    def __init__(self, folder: Path):
        self._ledger = _Register(folder, _roster())

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc) -> None:
        self._ledger.__exit__(*exc)

    def handoff(
        self, provider: CloudProvider, stage: Stage, control: Permission, now: int
    ) -> Ticket | None:
        return self._ledger.issue(_number(provider, stage), control, now)

    def receive(self, ticket: Ticket, chunks: Iterable[bytes], now: int) -> Acknowledgement:
        return self._ledger.receive(ticket, chunks, now)

    def meter(self, reading: Reading, now: int) -> Acknowledgement:
        return self._ledger.account(reading, now)

    def apply(self, provider: CloudProvider, stage: Stage, control: Permission, now: int) -> bool:
        return self._ledger.commit(_number(provider, stage), control, now)

    def state(self, provider: CloudProvider, now: int) -> State:
        return self._ledger.state(provider, now)

    def recover(self, now: int) -> None:
        self._ledger.recover(now)

    def stop(self, now: int, provider: CloudProvider | None = None) -> None:
        self._ledger.stop(now, provider)

    def restore(self, folder: Path) -> None:
        self._ledger.restore(folder)
