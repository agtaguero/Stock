"""B-PAIR/1. Reconcile two synthetic records, even if the proof arrived first.

This is a separate test journal. No network, user-supplied connector or account.
A parsed proof on its own never advances the order, grants a retry or counts as
delivery. Only the paired transition reaches the existing confirmation logic.
"""

import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import override

from services.foundation.rehearsal import second

from .p2_envelopes import Invalid, Reply, encode, reported
from .p2_order_relay import PlanRelay
from .p2_queue import Handoff

_CLAIMS = """CREATE TABLE claims(
    message TEXT NOT NULL, channel TEXT NOT NULL, number INTEGER NOT NULL,
    received INTEGER NOT NULL, seen INTEGER NOT NULL CHECK(seen>=received),
    relay_id TEXT, PRIMARY KEY(message,channel,number),
    FOREIGN KEY(message,channel,number) REFERENCES attempts(message,channel,number)
) STRICT"""
_HOLDS = """CREATE TABLE holds(
    message TEXT NOT NULL, channel TEXT NOT NULL, number INTEGER NOT NULL,
    stamp INTEGER NOT NULL, reason TEXT NOT NULL CHECK(reason IN ('identity','time','rejection')),
    PRIMARY KEY(message,channel,number),
    FOREIGN KEY(message,channel,number) REFERENCES attempts(message,channel,number)
) STRICT"""


@dataclass(frozen=True, slots=True)
class PairStatus:
    """UTC seconds. The claimed receipt time is exposed only after a successful pair."""

    state: str
    accepted: int | None
    proof: int | None
    received: int | None
    known: int | None


def _key(t: Handoff) -> tuple[str, str, int]:
    return (t.message.value, t.channel, t.attempt)


def _hold(db: sqlite3.Connection, t: Handoff, at: datetime, reason: str) -> None:
    # This also blocks any still unissued retries. It cannot undo an attempt
    # committed before this contradiction became visible.
    db.execute("INSERT INTO holds VALUES(?,?,?,?,?)", (*_key(t), second(at), reason))
    db.execute(
        """UPDATE slots SET blocked='conflict' WHERE message=? AND channel=?
              AND blocked IS NULL""",
        _key(t)[:2],
    )


class PairedPlan(PlanRelay):
    _name = "synthetic-receipt-pair-v1.sqlite"
    _app_id = 0x504E4238
    _tables = {**PlanRelay._tables, "claims": _CLAIMS, "holds": _HOLDS}

    @staticmethod
    @override
    def _disable(db: sqlite3.Connection) -> None:
        PlanRelay._disable(db)
        db.execute("""DELETE FROM claims WHERE NOT EXISTS (
            SELECT 1 FROM attempts a WHERE a.message=claims.message AND a.channel=claims.channel
            AND a.number=claims.number AND a.outcome='confirmed')""")

    def _lookup(self, db: sqlite3.Connection, t: Handoff) -> sqlite3.Row:
        if t.scope != self._scope or type(t.message) is not self._catalog:
            raise Invalid()
        row = db.execute(
            """SELECT a.started, a.accepted, a.observed, a.outcome, a.received,
                          r.relay_id AS service, p.received AS claimed, p.seen, p.relay_id AS device,
                          h.stamp AS held FROM attempts a LEFT JOIN relay r USING(message,channel,number)
                          LEFT JOIN claims p USING(message,channel,number)
                          LEFT JOIN holds h USING(message,channel,number)
                          WHERE a.message=? AND a.channel=? AND a.number=? AND a.scope=?""",
            (*_key(t), self._scope),
        ).fetchone()
        if row is None:
            raise Invalid()
        return row

    def _finish(self, db: sqlite3.Connection, t: Handoff, at: datetime) -> bool:
        row = self._lookup(db, t)
        if row["accepted"] is None or row["seen"] is None or row["held"] is not None:
            return False
        if row["service"] != row["device"]:
            _hold(db, t, at, "identity")
            return False
        if max(row["accepted"], row["seen"]) != second(at):
            raise Invalid()
        return self._record_locked(
            db, t, "confirmed", at, datetime.fromtimestamp(row["claimed"], UTC)
        )

    @override
    def observe(self, reply: Reply, at: datetime) -> bool:
        """Return whether a new, usable service reply was recorded."""
        t = self._checked_reply(reply)
        with self._at(at) as db:
            self._expire(db, second(at))
            row = self._lookup(db, t)
            if row["held"] is not None or reply.state == "unknown":
                return False
            if row["outcome"] == "confirmed":
                if reply.state != "accepted" or row["service"] != reply.provider_id:
                    raise Invalid()
                return False
            if reply.state == "failed" and (row["seen"] is not None or row["accepted"] is not None):
                _hold(db, t, at, "rejection")
                return False
            if reply.state == "accepted":
                if row["outcome"] == "failed":
                    _hold(db, t, at, "rejection")
                    return False
                if row["accepted"] is not None and row["service"] != reply.provider_id:
                    _hold(db, t, at, "identity")
                    return False
                if row["seen"] is not None and row["device"] != reply.provider_id:
                    _hold(db, t, at, "identity")
                    return False
            changed = self._observe_locked(db, t, reply, at)
            if changed and reply.state == "accepted":
                self._finish(db, t, at)
            return changed

    @override
    def receive(self, ticket: Handoff, proof: bytes, at: datetime) -> bool:
        """Return True only on confirmation. A provisional claim remains invisible to proofs()."""
        claim = reported(ticket, proof, at)
        received = second(claim.received)
        with self._at(at) as db:
            self._expire(db, second(at))
            row = self._lookup(db, ticket)
            if received < row["started"]:
                raise Invalid()
            if row["held"] is not None:
                return False
            if row["seen"] is not None:
                if row["claimed"] == received and row["device"] == claim.relay:
                    return False
                if row["outcome"] == "confirmed":
                    raise Invalid()
                _hold(db, ticket, at, "time" if row["device"] == claim.relay else "identity")
                return False
            if row["outcome"] == "failed":
                _hold(db, ticket, at, "rejection")
                return False
            db.execute(
                "INSERT INTO claims VALUES (?,?,?,?,?,?)",
                (*_key(ticket), received, second(at), claim.relay),
            )
            return self._finish(db, ticket, at)

    def status(self, ticket: Handoff, through: datetime) -> PairStatus:
        """Historical view. Never expose the second component to an earlier time."""
        encode(ticket)
        row = self._lookup(self._db, ticket)
        cutoff = second(through)
        if cutoff < row["started"]:
            raise Invalid()

        def visible(k: str) -> int | None:
            n = row[k]
            return n if n is not None and n <= cutoff else None

        accepted = visible("accepted")
        proof = visible("seen")
        known = visible("observed")
        if visible("held") is not None:
            state = "conflict"
        elif known is not None:
            state = row["outcome"]
        elif proof is not None:
            state = "proof"
        elif accepted is not None:
            state = "accepted"
        else:
            state = "unknown"
        confirmed = state == "confirmed"
        return PairStatus(
            state,
            accepted,
            proof,
            row["received"] if confirmed else None,
            known if confirmed else None,
        )


class RetryPlan(PairedPlan):
    """Separate rehearsal journal. Never schedule, send, or retry automatically."""

    _name = "synthetic-mail-retry-v1.sqlite"
    _app_id = 0x504E4239
    _retry_delays = (5, 30)
