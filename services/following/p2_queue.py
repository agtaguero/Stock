"""A closed phone/email transport exercise for isolated synthetic event catalogs.

There is no network method or destination. A handoff is an irrevocable counter
in SQLite. It starts unresolved, so a lost reply cannot cause an automatic retry.
"""

import sqlite3
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from enum import StrEnum
from typing import Literal

from services.foundation.rehearsal import RestorableStore, second
from services.market.instruments import SHANGHAI, next_session

from .delay import Confirmation
from .p2_batches import RollMessage
from .p2_order_events import Update

type Channel = Literal["phone", "email"]
type Outcome = Literal["accepted", "failed", "confirmed"]
CHANNELS: tuple[Channel, ...] = ("phone", "email")
BUY = date(2027, 1, 14)
SELL = next_session(BUY)
STOP = 1500


class Message(StrEnum):
    BUY_ORDER = "M9.1"
    BUY_CLOSE = "M9.2"
    BUY_CORRECTION = "M9.3"
    SELL_ORDER = "M10.1"
    SELL_CLOSE = "M10.2"
    SELL_CORRECTION = "M10.3"

    @property
    def plan(self) -> str:
        return self.value.split(".")[0]

    @property
    def version(self) -> int:
        return int(self.value[-1])

    @property
    def start(self) -> datetime:
        day = BUY if self.plan == "M9" else SELL
        return datetime.combine(day, time(9, 30), SHANGHAI) + timedelta(
            seconds=(0, STOP, STOP + 60)[self.version - 1]
        )

    @property
    def end(self) -> datetime:
        return self.start + timedelta(seconds=STOP if self.version == 1 else 3600)


class Watch(StrEnum):
    """Independent B-WATCH samples with no order, price, holdings, or real symbol."""

    RISK = "W19.1"
    EXIT = "W19.2"

    @property
    def plan(self) -> str:
        return "W19"

    @property
    def version(self) -> int:
        return 1 if self is Watch.RISK else 2

    @property
    def start(self) -> datetime:
        return datetime(2027, 1, 14, 10, 5 if self is Watch.RISK else 9, tzinfo=SHANGHAI)

    @property
    def end(self) -> datetime:
        return self.start + timedelta(minutes=5)


type Notice = Message | Watch | RollMessage | Update


@dataclass(frozen=True)
class Handoff:
    scope: str
    message: Notice
    channel: Channel
    attempt: int


def _channel(channel: Channel) -> Channel:
    if type(channel) is not str or channel not in CHANNELS:
        raise ValueError("仅支持测试手机与邮件")
    return channel


class _Delivery(RestorableStore):
    """Queues with separate catalogs, databases and restoration scopes."""

    _catalog: type[Message] | type[Watch] | type[RollMessage] | type[Update]
    # Seconds since the rejection was observed, not since the message was issued.
    # The original fixed exercises allow an immediate explicit retry.
    _retry_delays: tuple[int, int] = (0, 0)

    def _message(self, message: Notice) -> str:
        if type(message) is not self._catalog:
            raise ValueError("消息不属于本次固定演练")
        return message.value

    _tables = {
        "permissions": """CREATE TABLE permissions(
             channel TEXT PRIMARY KEY, generation INTEGER NOT NULL, since INTEGER,
             CHECK(channel IN ('phone','email'))) STRICT""",
        "published": """CREATE TABLE published(
             message TEXT PRIMARY KEY, plan TEXT NOT NULL, version INTEGER NOT NULL, seen INTEGER NOT NULL,
             UNIQUE(plan,version)) STRICT""",
        "slots": """CREATE TABLE slots(
             message TEXT REFERENCES published, channel TEXT REFERENCES permissions,
             generation INTEGER NOT NULL, deadline INTEGER NOT NULL, blocked TEXT,
             PRIMARY KEY(message,channel)) STRICT""",
        "attempts": """CREATE TABLE attempts(
             message TEXT NOT NULL, channel TEXT NOT NULL, number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 3),
             scope TEXT NOT NULL, started INTEGER NOT NULL, accepted INTEGER, outcome TEXT, observed INTEGER, received INTEGER,
             PRIMARY KEY(message,channel,number),
             FOREIGN KEY(message,channel) REFERENCES slots(message,channel)) STRICT""",
    }

    @staticmethod
    def _expire(db: sqlite3.Connection, stamp: int) -> None:
        db.execute(
            "UPDATE slots SET blocked='expired' WHERE blocked IS NULL AND deadline<=?", (stamp,)
        )

    def sync(self, at: datetime) -> None:
        """Advance a disconnected clock without attempting any delivery."""
        with self._at(at) as db:
            self._expire(db, second(at))

    def publish(self, message: Notice, at: datetime) -> bool:
        """Freeze the eligible audience even if it is empty. Never backfill a new subscriber."""
        with self._at(at) as db:
            return self._publish_locked(db, message, second(at))

    def _publish_locked(self, db: sqlite3.Connection, message: Notice, stamp: int) -> bool:
        """Allow a complete, newest-first catch-up to commit as one unit."""
        key, start = self._message(message), second(message.start)
        if stamp < start:
            raise ValueError("不能提前公布")
        self._expire(db, stamp)
        if db.execute("SELECT 1 FROM published WHERE message=?", (key,)).fetchone():
            return False
        version = db.execute(
            "SELECT coalesce(max(version),0) FROM published WHERE plan=?", (message.plan,)
        ).fetchone()[0]
        db.execute(
            "INSERT INTO published VALUES(?,?,?,?)", (key, message.plan, message.version, stamp)
        )
        if version > message.version:
            return False  # Synced a newer terminal state first. Retain history only.
        db.execute(
            """UPDATE slots SET blocked='superseded' WHERE blocked IS NULL
             AND message IN (SELECT message FROM published WHERE plan=? AND version<?)""",
            (message.plan, message.version),
        )
        if stamp >= second(message.end):
            return False
        # Never restore the original audience by starting a new subscription mid-plan.
        since = (
            second(message.subscription) if isinstance(message, (RollMessage, Update)) else start
        )
        for row in db.execute("SELECT * FROM permissions WHERE since<?", (since,)).fetchall():
            if type(message) is Message and message.version == 3:
                parent = f"{message.plan}.2"
            elif message is Update.CORRECTION:
                parent = Update.CANCELLED.value
            else:
                parent = None
            if parent is not None:
                cutoff = start if message is Update.CORRECTION else stamp
                if not db.execute(
                    """SELECT 1 FROM slots s JOIN attempts a USING(message,channel)
                    WHERE message=? AND channel=? AND generation=? AND outcome='confirmed'
                    AND observed<=?""",
                    (parent, row["channel"], row["generation"], cutoff),
                ).fetchone():
                    continue
            db.execute(
                "INSERT INTO slots VALUES(?,?,?,?,NULL)",
                (key, row["channel"], row["generation"], second(message.end)),
            )
        return True

    @classmethod
    def _dispatch_revision(
        cls, db: sqlite3.Connection, channel: Channel, stamp: int, *, detail: bool = False
    ) -> tuple[int, ...] | None:
        """Optional runtime gate inside the same transaction as the handoff."""
        return ()

    def handoff(
        self, message: Notice, channel: Channel, at: datetime, *, retry_of: Handoff | None = None
    ) -> Handoff | None:
        """An unresolved or accepted attempt reserves its slot permanently until evidence arrives."""
        pair = (self._message(message), _channel(channel))
        if retry_of is not None and (
            type(retry_of) is not Handoff
            or type(retry_of.attempt) is not int
            or retry_of.scope != self._scope
            or retry_of.message is not message
            or retry_of.channel != channel
        ):
            raise ValueError("重试必须引用本渠道的失败记录")
        with self._at(at) as db:
            self._expire(db, second(at))
            if self._dispatch_revision(db, channel, second(at)) is None:
                return None
            if not db.execute(
                """SELECT 1 FROM slots s JOIN permissions p USING(channel,generation)
                    WHERE message=? AND channel=? AND blocked IS NULL AND p.since IS NOT NULL""",
                pair,
            ).fetchone():
                return None
            last = db.execute(
                """SELECT number,outcome,observed FROM attempts WHERE message=? AND channel=?
                 ORDER BY number DESC LIMIT 1""",
                pair,
            ).fetchone()
            if last is None:
                if retry_of is not None:
                    return None
                number = 1
            elif (
                retry_of is None
                or retry_of.attempt != last["number"]
                or last["outcome"] != "failed"
                or last["number"] >= 3
                or last["observed"] is None
                or second(at) < last["observed"] + self._retry_delays[last["number"] - 1]
            ):
                return None
            else:
                number = last["number"] + 1
            db.execute(
                "INSERT INTO attempts(message,channel,number,scope,started) VALUES(?,?,?,?,?)",
                (*pair, number, self._scope, second(at)),
            )
            return Handoff(self._scope, message, channel, number)

    def record(
        self, ticket: Handoff, outcome: Outcome, at: datetime, *, delivered: datetime | None = None
    ) -> bool:
        """Evidence can arrive late. It must never re-enable delivery of a blocked message."""
        with self._at(at) as db:
            return self._record_locked(db, ticket, outcome, at, delivered)

    def _record_locked(
        self,
        db: sqlite3.Connection,
        ticket: Handoff,
        outcome: Outcome,
        at: datetime,
        delivered: datetime | None = None,
    ) -> bool:
        """Caller holds the clock transaction, including any matching relay record."""
        if (
            type(ticket) is not Handoff
            or ticket.scope != self._scope
            or type(ticket.attempt) is not int
            or type(outcome) is not str
            or outcome not in ("accepted", "failed", "confirmed")
            or (outcome == "confirmed") != (delivered is not None)
        ):
            raise ValueError("回执与本次演练不符")
        item = (
            self._message(ticket.message),
            _channel(ticket.channel),
            ticket.attempt,
            self._scope,
        )
        stamp, received = second(at), second(delivered) if delivered is not None else None
        self._expire(db, stamp)
        where = " WHERE message=? AND channel=? AND number=? AND scope=?"
        old = db.execute("SELECT * FROM attempts" + where, item).fetchone()
        if old is None or (received is not None and not old["started"] <= received <= stamp):
            raise ValueError("回执时序或次数不符")
        if outcome == "accepted":
            if old["accepted"] is not None or old["outcome"] is not None:
                return False
            db.execute("UPDATE attempts SET accepted=?" + where, (stamp, *item))
        elif old["outcome"] is not None:
            if (old["outcome"], old["received"]) != (outcome, received):
                raise ValueError("同一次尝试的最终回执冲突")
            return False
        else:
            db.execute(
                "UPDATE attempts SET outcome=?,observed=?,received=?" + where,
                (outcome, stamp, received, *item),
            )
        return True

    def pending(self) -> list[Handoff]:
        """Reconcile known attempts after a crash without authorizing another attempt."""
        rows = self._db.execute(
            """SELECT message,channel,number FROM attempts
            WHERE outcome IS NULL AND scope=? ORDER BY started,message,channel""",
            (self._scope,),
        )
        return [Handoff(self._scope, self._catalog(r[0]), r[1], r[2]) for r in rows]

    def history(self, message: Notice) -> list[dict]:
        rows = self._db.execute(
            """SELECT channel,number,started,accepted,observed,received,blocked,
                coalesce(outcome,CASE WHEN number IS NULL THEN 'queued' WHEN accepted IS NOT NULL
                    THEN 'accepted' ELSE 'unknown' END) AS state
                FROM slots LEFT JOIN attempts USING(message,channel)
                WHERE message=? ORDER BY channel,number""",
            (self._message(message),),
        )
        return [dict(r) for r in rows]

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        db.execute("UPDATE permissions SET since=NULL")
        db.execute("UPDATE slots SET blocked='revoked' WHERE blocked IS NULL")


class _Follower(_Delivery):
    def follow(self, channel: Channel, enabled: bool, at: datetime) -> None:
        _channel(channel)
        if type(enabled) is not bool:
            raise ValueError("需要明确的订阅状态")
        with self._at(at) as db:
            self._expire(db, second(at))
            if enabled:
                db.execute(
                    """INSERT INTO permissions VALUES(?,1,?) ON CONFLICT(channel)
                    DO UPDATE SET generation=generation+1,since=excluded.since WHERE since IS NULL""",
                    (channel, second(at)),
                )
            else:
                db.execute("UPDATE permissions SET since=NULL WHERE channel=?", (channel,))
                db.execute(
                    "UPDATE slots SET blocked='revoked' WHERE channel=? AND blocked IS NULL",
                    (channel,),
                )


class Queue(_Follower):
    """Two monthly orders. Risk receipts never enter the monthly delay clock."""

    _catalog = Message
    _app_id = 0x504E5131
    _name = "synthetic-notices-v1.sqlite"

    def confirmations(
        self, message: Message, *, known_by: datetime | None = None
    ) -> tuple[Confirmation | None, Confirmation | None]:
        """One SQLite snapshot for both channels, relative to this exact order revision."""
        if type(message) is not Message or message not in (Message.BUY_ORDER, Message.SELL_ORDER):
            raise ValueError("只能依据原始委托确认时刻")
        cutoff = second(known_by) if known_by is not None else None
        origin = second(message.start)
        evidence = {
            r["channel"]: Confirmation(r["received"] - origin, r["observed"] - origin)
            for r in self.history(message)
            if r["state"] == "confirmed" and (cutoff is None or r["observed"] <= cutoff)
        }
        return evidence.get("phone"), evidence.get("email")

    def receipts(
        self, message: Message, *, known_by: datetime | None = None
    ) -> tuple[int | None, int | None]:
        """Delivery history only. Use confirmations to decide eligibility."""
        phone, email = self.confirmations(message, known_by=known_by)
        return phone.delivered if phone else None, email.delivered if email else None


class WatchQueue(_Delivery):
    """B-WATCH / 1.0 · TEST19, risk and exit only. No order methods or data."""

    _catalog = Watch
    _app_id = 0x504E5731
    _name = "synthetic-watch-v1.sqlite"
    _tables = {
        **_Delivery._tables,
        "watch": """CREATE TABLE watch(
            channel TEXT PRIMARY KEY REFERENCES permissions,
            team_since INTEGER, retained_since INTEGER) STRICT""",
    }

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        _Delivery._disable(db)
        db.execute("DELETE FROM watch")

    def stop_all(self, at: datetime) -> None:
        with self._at(at) as db:
            self._expire(db, second(at))
            self._disable(db)

    def configure(self, channel: Channel, at: datetime, *, team: bool, retained: bool) -> None:
        """Freeze individual grant start times, not just the union of two checkboxes."""
        _channel(channel)
        if type(team) is not bool or type(retained) is not bool:
            raise ValueError("分别确认团队订阅与 TEST19 单独保留状态")
        stamp = second(at)
        with self._at(at) as db:
            self._expire(db, stamp)
            old = db.execute("SELECT * FROM watch WHERE channel=?", (channel,)).fetchone()

            def active(key: str, enabled: bool) -> int | None:
                if not enabled:
                    return None
                return old[key] if old and old[key] is not None else stamp

            a, b = active("team_since", team), active("retained_since", retained)
            since = min((t for t in (a, b) if t is not None), default=None)
            db.execute(
                """INSERT INTO permissions VALUES(?,1,?) ON CONFLICT(channel)
                   DO UPDATE SET since=excluded.since,
                   generation=generation+(permissions.since IS NULL AND excluded.since IS NOT NULL)""",
                (channel, since),
            )
            db.execute(
                """INSERT INTO watch VALUES(?,?,?) ON CONFLICT(channel)
                   DO UPDATE SET team_since=excluded.team_since,retained_since=excluded.retained_since""",
                (channel, a, b),
            )
            # If only a newer grant survives, even a pending or failed old
            # attempt cannot be sent under it. Same-second ordering is unknown.
            for message in Watch:
                if since is None or second(message.start) <= since:
                    db.execute(
                        """UPDATE slots SET blocked='revoked' WHERE channel=?
                           AND message=? AND blocked IS NULL""",
                        (channel, message.value),
                    )
