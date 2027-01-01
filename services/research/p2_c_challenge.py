"""Non-GPT C team on the already disclosed, synthetic B-SIX windows.

Two independent first passes, then a strictly later counter-review. There is
no transport, local model, portfolio target, notification or live credential.
"""

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Self

from packages.contracts.pilot_research import CloudProvider
from services.quant.pilot_study import WINDOWS, require_fixture

from .p2_benchmark import Receipt, read_object, stream_question
from .p2_catalog import Scope
from .p2_reconcile import Acknowledgement, Permission, _ProofBook
from .p2_reservations import Reading, Step, Ticket
from .p2_routing import Job, Pin, Profile, Role, preview
from .p2_team_limits import Account, TeamBook
from .pilot_cloud import Blocked
from .pilot_protocol import MODELS
from .pilot_teams import Seat
from .policy import Material, permitted

OPEN, CLOSE = 101, 160
_INITIAL = frozenset({"sample", "preceding", "volume"})
_FOLLOW = _INITIAL | {"missed"}
VOLUMES = Material(_FOLLOW, frozenset({"send", "calculate", "followup", "adopt"}))
ROUTES: tuple[tuple[CloudProvider, Role], ...] = (
    ("deepseek", "C"),
    ("qwen", "C-counter"),
    ("qwen", "C-counter"),
)
type Grants = tuple[Permission, Permission]
_INSTRUCTIONS = (
    "按样本原顺序列出未达标编号，字段 missed。",
    "按原顺序给出每例达标所需最小整数，字段 floors。",
    "复核已封存的 missed。按原顺序给出每例尚缺数量，达标填 0，字段 gaps。",
)


def _roster() -> tuple[Step, ...]:
    steps = []
    for n, (provider, role) in enumerate(ROUTES, 1):
        scope = Scope(provider, 1, 1, "local", 1, 1)
        fields = _FOLLOW if n == 3 else _INITIAL
        # The review permission remains checkable at publication. Actual issuance
        # and signing have the separate, earlier, exclusive CLOSE boundary.
        job = Job(n, role, scope, (Pin(MODELS[provider], "R1"),), 300, 2, (VOLUMES,), fields, True)
        steps.append(Step(3, 1, 1, 1, 1, n, job))
    return tuple(steps)


def _task(ticket: Ticket) -> str:
    # Public per-attempt alias. The database ticket never leaves the simulator.
    label = sha256(ticket.operation.encode("ascii")).hexdigest()[:24]
    return f"C3/{ticket.number}/{label}"


@dataclass(frozen=True, slots=True)
class Check:
    sample: str
    before: int
    volume: int

    @property
    def minimum(self) -> int:
        return (3 * self.before + 4) // 5

    @property
    def gap(self) -> int:
        return max(0, self.minimum - self.volume)


def _facts() -> tuple[Check, ...]:
    require_fixture(WINDOWS)
    return tuple(Check(w.key, sum(w.signal.preceding), w.signal.volume) for w in WINDOWS)


def _answer(ticket: Ticket) -> dict:
    facts = _facts()
    if ticket.number == 1:
        return dict(
            task=_task(ticket), missed=[w.sample for w in facts if 5 * w.volume < 3 * w.before]
        )
    if ticket.number == 2:
        return dict(task=_task(ticket), floors=[w.minimum for w in facts])
    return dict(task=_task(ticket), gaps=[w.gap for w in facts])


def _request(ticket: Ticket) -> bytes:
    n = ticket.number
    require_fixture(WINDOWS)
    rows = [
        dict(sample=w.key, preceding=w.signal.preceding, volume=w.signal.volume) for w in WINDOWS
    ]
    q: dict = dict(
        task=_task(ticket),
        rows=rows,
        instruction="虚构资料。成交量达到前五日均量三倍即达标。只返回 JSON，原样带回 task。"
        + _INSTRUCTIONS[n - 1],
    )
    if n == 3:
        # Only reachable after both first responses matched the full reference.
        q["missed"] = [w.sample for w in _facts() if w.gap > 0]
    return stream_question(ticket.scope.provider, q)


def _canonical(value: object) -> bytes:
    # Unlike Python equality this distinguishes true, 1 and 1.0.
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


@dataclass(frozen=True, slots=True)
class Question:
    ticket: Ticket
    body: bytes


@dataclass(frozen=True, slots=True)
class Result:
    signed_at: int | None
    usable: bool
    facts: tuple[Check, ...]
    calls: Account
    # Each entry is when both the valid stream and its meter were available.
    sealed: tuple[int | None, ...]


class _Ledger(_ProofBook, TeamBook):
    _name = "p2-test-c-challenge.sqlite"
    _app_id = 0x43434831
    _tables = {
        **TeamBook._tables,
        "proofs": _ProofBook._tables["proofs"],
        "signature": """CREATE TABLE signature(
            singleton INTEGER PRIMARY KEY CHECK(singleton=1), origin TEXT NOT NULL,
            signed INTEGER NOT NULL CHECK(signed>=101 AND signed<160)) STRICT""",
    }

    def _allowed(
        self, db: sqlite3.Connection, n: int, grants: Grants, now: int, purpose: str
    ) -> bool:
        job = self._jobs[n]
        provider = job.scope.provider
        if self._usage(db, provider, now).frozen:
            return False
        relevant = (
            grants[0 if n == 1 else 1] if type(grants) is tuple and len(grants) == 2 else None
        )
        if (
            type(relevant) is not Permission
            or type(relevant.profile) is not Profile
            or relevant.materials != job.materials
            or not permitted(relevant.materials, purpose, now, job.fields)
            or preview((job,), (relevant.profile,), now).choices[0].pin != job.approved[0]
        ):
            self.lock(db, provider, "permission")
            return False
        return True

    def _ready(self, db: sqlite3.Connection) -> tuple[int | None, ...]:
        # A conflict freezes use separately, preserving the earlier audit trail.
        rows = db.execute(
            """SELECT number,committed FROM calls JOIN proofs USING(number)
            WHERE stage='settled' AND origin=? AND verified=1""",
            (self._scope,),
        ).fetchall()
        stamps = dict(rows)
        return tuple(stamps.get(i) for i in (1, 2, 3))

    def issue(self, n: int, grants: Grants, now: int) -> Question | None:
        if type(n) is not int or n not in self._jobs:
            raise Blocked("只支持已登记的 C 队任务")
        with self._transaction(now) as db:
            if (
                not OPEN <= now < CLOSE
                or db.execute("SELECT 1 FROM calls WHERE number=?", (n,)).fetchone()
            ):
                return None
            if n == 3:
                if any(t is None or t >= now for t in self._ready(db)[:2]):
                    return None
                if not all(self._allowed(db, i, grants, now, "adopt") for i in (1, 2)):
                    return None
            if not self._allowed(db, n, grants, now, "followup" if n == 3 else "send"):
                return None
            profile = grants[0 if n == 1 else 1].profile
            if self._reserve(db, (n,), (profile,), now) != (n,):
                return None
            t = self._claim(db, n, (profile,), now)
            if t is None:
                self.lock(db, profile.active.provider, "handoff")
                return None
            body = _request(t)
            db.execute(
                "INSERT INTO proofs(number,origin,request_id) VALUES(?,?,?)",
                (n, t.copy, sha256(body).digest()),
            )
            return Question(t, body)

    def receive(self, t: Ticket, chunks: Iterable[bytes], now: int) -> Acknowledgement:
        self.bound(self._db, t)
        provider = t.scope.provider
        try:
            receipt = read_object(provider, chunks)
            if isinstance(receipt, Receipt):
                raise ValueError("缺少完整答复")
            payload, tokens = receipt
            actual = _canonical(payload)
            valid = actual == _canonical(_answer(t))
            digest = sha256(_canonical([tokens, payload])).digest()
        except (OSError, RecursionError, ValueError):
            with self._transaction(now) as db:
                self.bound(db, t)
                self.lock(db, provider, "interrupted")
            return "incomplete"
        with self._transaction(now) as db:
            row = self.bound(db, t)
            if row["reply"] is not None:
                if row["reply"] == digest:
                    return "duplicate"
                self.lock(db, provider, "stream-conflict")
                return "conflict"
            if not valid:
                self.lock(db, provider, "mismatch")
            db.execute(
                """UPDATE proofs SET reply=?,tokens=?,received=?,verified=?
                          WHERE number=?""",
                (digest, tokens, now, int(valid), t.number),
            )
        return "recorded" if valid else "invalid"

    def seal(self, t: Ticket, grants: Grants, now: int) -> bool:
        with self._transaction(now) as db:
            row = self.bound(db, t)
            if (
                now >= CLOSE
                or row["committed"] is not None
                or row["stage"] != "settled"
                or row["verified"] != 1
            ):
                return False
            if not self._allowed(db, t.number, grants, now, "calculate"):
                return False
            if (
                db.execute("SELECT request_id FROM proofs WHERE number=?", (t.number,)).fetchone()[
                    0
                ]
                != sha256(_request(t)).digest()
            ):
                self.lock(db, t.scope.provider, "protocol")
                return False
            db.execute("UPDATE proofs SET committed=? WHERE number=?", (now, t.number))
            return True

    def sign(self, authorized: bool, grants: Grants, now: int) -> bool:
        with self._transaction(now) as db:
            if (
                not authorized
                or now >= CLOSE
                or any(t is None or t >= now for t in self._ready(db))
            ):
                return False
            if not all(self._allowed(db, n, grants, now, "adopt") for n in self._jobs):
                return False
            return bool(
                db.execute(
                    "INSERT OR IGNORE INTO signature VALUES(1,?,?)", (self._scope, now)
                ).rowcount
            )

    def publish(self, grants: Grants, now: int) -> Result:
        if type(now) is not int or now < CLOSE:
            raise Blocked("未到 C 队封存截止时间")
        with self._transaction(now) as db:
            signed = db.execute("SELECT signed,origin FROM signature").fetchone()
            usable = bool(
                signed
                and signed[1] == self._scope
                and all(self._allowed(db, n, grants, now, "adopt") for n in self._jobs)
            )
            account = next(a for a in self._balance(db, now).accounts if a.owner == "C")
            return Result(
                signed[0] if signed else None,
                usable,
                _facts() if usable else (),
                account,
                self._ready(db),
            )


class Challenge:
    """Only the original test manager can explicitly sign the fixed observation."""

    def __init__(self, folder: Path, manager: Seat):
        if type(manager) is not Seat or (manager.team, manager.term, manager.provider) != (
            "C",
            "C-1",
            "deepseek",
        ):
            raise Blocked("仅供固定的 C 队席位")
        self._seat = manager
        self._ledger = _Ledger(folder, _roster())

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc) -> None:
        self._ledger.__exit__(*exc)

    def handoff(self, n: int, grants: Grants, now: int) -> Question | None:
        return self._ledger.issue(n, grants, now)

    def receive(self, ticket: Ticket, chunks: Iterable[bytes], now: int) -> Acknowledgement:
        return self._ledger.receive(ticket, chunks, now)

    def meter(self, reading: Reading, now: int) -> Acknowledgement:
        return self._ledger.account(reading, now)

    def seal(self, ticket: Ticket, grants: Grants, now: int) -> bool:
        return self._ledger.seal(ticket, grants, now)

    def sign(self, manager: Seat, grants: Grants, now: int) -> bool:
        return self._ledger.sign(manager is self._seat, grants, now)

    def publish(self, grants: Grants, now: int) -> Result:
        return self._ledger.publish(grants, now)

    def recover(self, now: int) -> None:
        self._ledger.recover(now)

    def stop(self, now: int) -> None:
        self._ledger.stop(now)

    def restore(self, folder: Path) -> None:
        self._ledger.restore(folder)
