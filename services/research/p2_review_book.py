"""Receipt binding shared by the two fixed, offline team exercises.

Only the exercise selects an approved job, document version and manager.
This layer binds a request, exact JSON reply and separate usage receipt.
"""

import json
import sqlite3
from abc import ABC, abstractmethod
from collections.abc import Iterable
from dataclasses import dataclass
from hashlib import sha256

from .p2_benchmark import Receipt, read_object
from .p2_reconcile import Acknowledgement, Permission, _ProofBook
from .p2_reservations import Ticket
from .p2_routing import Profile, preview
from .p2_team_limits import TeamBook
from .policy import permitted


def _canonical(value: object) -> bytes:
    # Unlike Python equality this distinguishes true, 1 and 1.0.
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


@dataclass(frozen=True, slots=True)
class Question:
    ticket: Ticket
    body: bytes


class ReviewBook(_ProofBook, TeamBook, ABC):
    _tables = {**TeamBook._tables, "proofs": _ProofBook._tables["proofs"]}

    @staticmethod
    @abstractmethod
    def _body(t: Ticket, /) -> bytes: ...

    @staticmethod
    @abstractmethod
    def _expected(t: Ticket, /) -> dict: ...

    def _permitted(
        self, db: sqlite3.Connection, n: int, relevant: Permission | None, now: int, purpose: str
    ) -> bool:
        job = self._jobs[n]
        provider = job.scope.provider
        if self._usage(db, provider, now).frozen:
            return False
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

    def _sealed(self, db: sqlite3.Connection, numbers: tuple[int, ...]) -> tuple[int | None, ...]:
        # A conflict freezes use separately, preserving the earlier audit trail.
        rows = db.execute(
            """SELECT number,committed FROM calls JOIN proofs USING(number)
            WHERE stage='settled' AND origin=? AND verified=1""",
            (self._scope,),
        ).fetchall()
        stamps = dict(rows)
        return tuple(stamps.get(i) for i in numbers)

    def _issue(self, db: sqlite3.Connection, n: int, profile: Profile, now: int) -> Question | None:
        if self._reserve(db, (n,), (profile,), now) != (n,):
            return None
        t = self._claim(db, n, (profile,), now)
        if t is None:
            self.lock(db, profile.active.provider, "handoff")
            return None
        body = self._body(t)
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
            valid = actual == _canonical(self._expected(t))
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

    def _seal(
        self, db: sqlite3.Connection, t: Ticket, control: Permission | None, now: int
    ) -> bool:
        row = self.bound(db, t)
        if row["committed"] is not None or row["stage"] != "settled" or row["verified"] != 1:
            return False
        if not self._permitted(db, t.number, control, now, "calculate"):
            return False
        if (
            db.execute("SELECT request_id FROM proofs WHERE number=?", (t.number,)).fetchone()[0]
            != sha256(self._body(t)).digest()
        ):
            self.lock(db, t.scope.provider, "protocol")
            return False
        db.execute("UPDATE proofs SET committed=? WHERE number=?", (now, t.number))
        return True
