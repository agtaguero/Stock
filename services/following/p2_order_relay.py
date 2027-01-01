"""Offline worker and local, time-bounded receipts for the frozen B-TEST plan."""

import sqlite3
from dataclasses import dataclass
from datetime import datetime

from services.foundation.rehearsal import second

from . import fixtures
from .delay import Confirmation, Observation, compare_confirmed
from .p2_background import _Worker
from .p2_order_events import ZERO, Update
from .p2_queue import Channel, _channel, _Delivery, _Follower
from .p2_relay import _RELAY, _Proofs

_GO = (Update.PLAN, Update.ORDER, Update.MERGED, Update.CANCELLED, Update.CORRECTION)
_NO = (Update.PLAN, Update.REFUSED)


@dataclass(frozen=True, slots=True)
class Detail:
    """Local historical detail only. Never copied into a default envelope."""

    event: Update
    parent: str | None
    revision: int
    filled: int
    cancelled: int
    remaining: int
    average_fen: int | None
    known: int
    obsolete: bool


def _detail(message: Update, known: int, through: int) -> Detail:
    old = through >= second(message.end)
    if message is Update.REFUSED:
        return Detail(message, Update.PLAN.value, 1, 0, 0, 0, None, known, old)
    opened, order = fixtures.opened(1)
    first, merged, closed = fixtures.finished(1, expire=False)
    event = {
        Update.PLAN: opened,
        Update.ORDER: order,
        Update.MERGED: merged,
        Update.CANCELLED: closed,
        Update.CORRECTION: fixtures.correction(closed),
    }[message]
    if (
        (event.id, event.version, event.time)
        != (message.value, message.revision, message.start.strftime("%H:%M:%S"))
        or first.time != Update.ORDER.end.strftime("%H:%M:%S")
        or (
            message is not Update.PLAN
            and event.filledShares + event.cancelledShares + event.remainingShares
            != fixtures.SHARES
        )
    ):
        raise ValueError("样例发生变化，请核对原委托")
    if message is Update.CANCELLED:
        old = old or through >= second(Update.CORRECTION.start)
    return Detail(
        message,
        event.original,
        event.version,
        event.filledShares,
        event.cancelledShares,
        event.remainingShares,
        event.averageFen,
        known,
        old,
    )


class PlanRelay(_Worker, _Proofs, _Follower):
    """Only the authorized synthetic path can ever publish an order."""

    _name = "synthetic-pilot-plan-v1.sqlite"
    _app_id = 0x504E4233
    _catalog = Update
    _tables = {**_Delivery._tables, "relay": _RELAY, **_Worker._worker_tables}
    _maximum = 1400

    @classmethod
    def _schedule(cls) -> tuple[Update, ...]:
        _, order = fixtures.opened(1)
        if (order.remainingShares, fixtures.SHARES) != (1400, 1400):
            raise ValueError("原委托数量与登记不符")
        return _GO if order.remainingShares <= cls._maximum else _NO

    @classmethod
    def _due(cls, stamp: int) -> tuple[Update, ...]:
        return tuple(m for m in cls._schedule() if second(m.start) <= stamp)

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        _Delivery._disable(db)
        _Worker._stop(db)

    def received(self, channel: Channel, through: datetime) -> tuple[Detail, ...]:
        """One database view. A late proof cannot replace a newer event in the timeline."""
        cutoff = second(through)
        rows = self._db.execute(
            """SELECT message,observed FROM attempts JOIN published USING(message)
            WHERE channel=? AND outcome='confirmed' AND observed<=? ORDER BY version""",
            (_channel(channel), cutoff),
        ).fetchall()
        return tuple(_detail(Update(row[0]), row[1] - second(ZERO), cutoff) for row in rows)

    def proofs(self, through: datetime) -> tuple[Confirmation | None, Confirmation | None]:
        """Use only this order, not any delivery of the plan notice or terminal state."""
        start = second(ZERO)
        cutoff = second(through)
        evidence = {
            row["channel"]: Confirmation(row["received"] - start, row["observed"] - start)
            for row in self.history(Update.ORDER)
            if row["state"] == "confirmed"
            and row["observed"] <= cutoff
            and row["received"] < second(Update.ORDER.end)
        }
        return evidence.get("phone"), evidence.get("email")

    def review(self, through: datetime, *, only: Channel | None = None) -> tuple[Observation, ...]:
        """Historical quotes as known by the cut. No broker or execution method."""
        if only is not None:
            _channel(only)
        elapsed = second(through) - second(ZERO)
        if elapsed < 0 or Update.ORDER not in self._schedule():
            return ()
        phone, email = self.proofs(through)
        rows = compare_confirmed(
            tuple(q for q in fixtures.TAPE if q.visible_s <= elapsed),
            limit_fen=fixtures.LIMIT,
            stop_s=fixtures.STOP,
            phone=phone if only != "email" else None,
            email=email if only != "phone" else None,
        )
        return tuple(rows)


class RejectedRelay(PlanRelay):
    """A different database scope and a hard 1,300-share test ceiling."""

    _name = "synthetic-pilot-refused-v1.sqlite"
    _app_id = 0x504E4234
    _maximum = 1300
