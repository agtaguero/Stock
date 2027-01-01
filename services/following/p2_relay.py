"""Bind relay acceptance and independent delivery proof in the same local journal.

These two dedicated fixture stores do not open the desktop database. No API for
external mail, untrusted webhooks, addresses, credentials or free-form messages.
"""

import re
import sqlite3
from datetime import datetime

from .p2_envelopes import Invalid, Reply, delivered, encode
from .p2_queue import Handoff, Outcome, Queue, WatchQueue, _Delivery

_RELAY = """CREATE TABLE relay(
    message TEXT NOT NULL,channel TEXT NOT NULL,number INTEGER NOT NULL,
    relay_id TEXT UNIQUE,PRIMARY KEY(message,channel,number),
    FOREIGN KEY(message,channel,number) REFERENCES attempts(message,channel,number)
) STRICT"""


class _Proofs(_Delivery):
    def record(
        self, ticket: Handoff, outcome: Outcome, at: datetime, *, delivered: datetime | None = None
    ) -> bool:
        raise Invalid()  # No manually asserted outcome on this path.

    def observe(self, reply: Reply, at: datetime) -> bool:
        """Persist a validated synthetic response. A dropped reply leaves no retry grant."""
        t = self._checked_reply(reply)
        if reply.state == "unknown":
            self.sync(at)
            return False
        with self._at(at) as db:
            return self._observe_locked(db, t, reply, at)

    def _checked_reply(self, reply: Reply) -> Handoff:
        if type(reply) is not Reply or type(reply.state) is not str:
            raise Invalid()
        t = reply.ticket
        encode(t)
        if self._scope != t.scope or type(t.message) is not self._catalog:
            raise Invalid()
        if reply.state == "unknown":
            return t
        if reply.state not in ("accepted", "failed"):
            raise Invalid()
        if t.channel == "phone":
            if (
                reply.state != "accepted"
                or type(reply.provider_id) is not str
                or not re.fullmatch("[a-zA-Z0-9_-]{6,64}", reply.provider_id)
            ):
                raise Invalid()
        elif reply.provider_id is not None:
            raise Invalid()
        return t

    def _observe_locked(
        self, db: sqlite3.Connection, t: Handoff, reply: Reply, at: datetime
    ) -> bool:
        """Caller validates reply scope and state and holds the clock transaction."""
        if reply.state not in ("accepted", "failed"):
            raise Invalid()
        key = (t.message.value, t.channel, t.attempt)
        prior = db.execute(
            "SELECT relay_id FROM relay WHERE message=? AND channel=? AND number=?", key
        ).fetchone()
        if prior is not None:
            if reply.state != "accepted" or prior[0] != reply.provider_id:
                raise Invalid()
            return False
        changed = self._record_locked(db, t, reply.state, at)
        if reply.state == "accepted":
            if not changed:
                raise Invalid()
            try:
                db.execute("INSERT INTO relay VALUES (?,?,?,?)", (*key, reply.provider_id))
            except sqlite3.IntegrityError:
                raise Invalid() from None  # Roll the acceptance back too.
        return changed

    def receive(self, ticket: Handoff, proof: bytes, at: datetime) -> bool:
        """A late receipt can correct history, never recreate an expired slot."""
        encode(ticket)
        if ticket.scope != self._scope or type(ticket.message) is not self._catalog:
            raise Invalid()
        with self._at(at) as db:
            match = db.execute(
                "SELECT relay_id FROM relay WHERE message=? AND channel=? AND number=?",
                (ticket.message.value, ticket.channel, ticket.attempt),
            ).fetchone()
            if match is None:
                raise Invalid()
            accepted = Reply(ticket, "accepted", match[0])
            instant = delivered(ticket, accepted, proof, at)
            return self._record_locked(db, ticket, "confirmed", at, instant)


class RelayQueue(_Proofs, Queue):
    _app_id = 0x504E5231
    _name = "synthetic-relay-v1.sqlite"
    _tables = {**Queue._tables, "relay": _RELAY}


class WatchRelay(_Proofs, WatchQueue):
    _app_id = 0x504E5232
    _name = "synthetic-watch-relay-v1.sqlite"
    _tables = {**WatchQueue._tables, "relay": _RELAY}
