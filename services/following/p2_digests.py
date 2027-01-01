"""Synthetic B-SUM daily and weekly proofs. No account, service or scheduler."""

import json
import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta
from email import policy
from email.message import EmailMessage
from email.utils import format_datetime
from enum import StrEnum
from hashlib import sha256
from pathlib import Path
from typing import Literal, override

from services.foundation.rehearsal import second
from services.market.instruments import SHANGHAI

from .p2_envelopes import FROM, TO, TOPIC
from .p2_queue import BUY, CHANNELS, SELL, Channel, Message
from .p2_relay import RelayQueue

type Frequency = Literal["daily", "weekly"]
type Mode = Literal["off", "brief", "detail"]


class Period(StrEnum):
    FIRST = "first"
    SECOND = "second"
    WEEK = "week"

    @property
    def frequency(self) -> Frequency:
        return "weekly" if self is Period.WEEK else "daily"

    @property
    def start(self) -> datetime:
        day = SELL if self is Period.SECOND else BUY
        if self is Period.WEEK:
            day -= timedelta(days=day.weekday())
        return datetime.combine(day, time.min, SHANGHAI)

    @property
    def end(self) -> datetime:
        return self.start + timedelta(days=7 if self is Period.WEEK else 1)

    @property
    def title(self) -> str:
        if self is Period.WEEK:
            return (
                "周报 "
                + str(self.start.date())
                + " 至 "
                + str((self.end - timedelta(days=1)).date())
            )
        return "日报 " + str(self.start.date())


class Identity(StrEnum):
    """Fixed mock outcomes, never credentials or a product authentication mechanism."""

    ABSENT = "absent"
    OTHER = "another_fixture"
    VERIFIED = "matched_fixture"


@dataclass(frozen=True, slots=True)
class Review:
    period: Period
    channel: Channel
    mode: Mode
    generation: int
    revision: int
    prepared: int
    authority: tuple[int, ...] = ()


@dataclass(frozen=True, slots=True)
class Digest:
    period: Period
    channel: Channel
    mode: Mode
    notices: int
    attempts: int
    confirmed: int
    accepted: int
    unknown: int
    failed: int
    untouched: int
    corrections: int
    content: bytes = field(repr=False)


@dataclass(frozen=True, slots=True)
class _Row:
    message: Message
    attempts: int
    state: str
    superseded: bool


def _visible(db: sqlite3.Connection, review: Review) -> list[_Row]:
    """Only evidence first observed before the exclusive Shanghai cutoff is admissible."""
    start, stop = second(review.period.start), second(review.period.end)
    data = db.execute(
        """SELECT s.message, a.number,
        CASE WHEN a.observed<:stop THEN a.outcome WHEN a.accepted<:stop THEN 'accepted'
          WHEN a.number IS NOT NULL THEN 'unknown' ELSE 'untouched' END AS state,
        EXISTS(SELECT 1 FROM published p2 WHERE p2.plan=p.plan AND p2.version>p.version
          AND p2.seen<:stop) AS superseded
        FROM slots s JOIN published p USING(message)
        LEFT JOIN attempts a ON a.message=s.message AND a.channel=s.channel AND a.started<:stop
        WHERE p.seen>=:start AND p.seen<:stop AND s.channel=:channel AND s.generation=:generation
        ORDER BY p.seen,p.version,a.number""",
        dict(start=start, stop=stop, channel=review.channel, generation=review.generation),
    )
    latest: dict[Message, _Row] = {}
    for r in data:
        msg = Message(r["message"])
        latest[msg] = _Row(msg, r["number"] or 0, r["state"], bool(r["superseded"]))
    return list(latest.values())


_LABELS = {
    Message.BUY_ORDER: "模拟买入委托，已过期",
    Message.SELL_ORDER: "模拟卖出委托，已过期",
    Message.BUY_CLOSE: "模拟买入结束",
    Message.SELL_CLOSE: "模拟卖出结束，剩余已撤销",
    Message.BUY_CORRECTION: "更正 M9.2，补记 09:55 结束，原成交保留",
    Message.SELL_CORRECTION: "更正 M10.2，补记 09:55 撤销，原成交保留",
}
_STATES = {
    "confirmed": "送达已证实",
    "accepted": "仅受理",
    "unknown": "结果未知",
    "failed": "明确失败",
    "untouched": "未交接",
}


def _wire(review: Review, rows: list[_Row], counts: Counter[str]) -> bytes:
    # Fixed, fictional destinations. Subjects and phone banners expose no event details.
    kind = "周报" if review.period is Period.WEEK else "日报"
    title = "观潮 · 离线演练" + kind
    if review.channel == "phone":
        return json.dumps(
            dict(topic=TOPIC, title=title, message="报告已生成，请在本机核对。仅供复盘。"),
            ensure_ascii=False,
            sort_keys=True,
        ).encode()
    text = [
        "观潮 · 合成" + review.period.title + "（上海时间）",
        "仅统计本渠道截止前已知的结果。送达证明不代表阅读。",
        "提醒 " + str(len(rows)) + " 条，交接 " + str(sum(r.attempts for r in rows)) + " 次。",
        "，".join(label + " " + str(counts[key]) for key, label in _STATES.items()) + "。",
    ]
    if review.mode == "detail":
        for r in rows:
            detail = _LABELS[r.message] if r.state == "confirmed" else "内容隐藏"
            if r.superseded:
                detail += "，此版本已被替代"
            text.append(f"{r.message.value} · {_STATES[r.state]} · {detail}")
    text.append("全部为虚构历史。报告不触发委托，不作为提醒延迟起点。")
    mail = EmailMessage(policy=policy.SMTP)
    mail["From"] = FROM
    mail["To"] = TO
    mail["Subject"] = title
    mail["Date"] = format_datetime(review.period.end)
    mail["Message-ID"] = f"<fixture-sum-{review.period.name.lower()}@stock.invalid>"
    mail.set_content("\n".join(text), charset="utf-8", cte="base64")
    return mail.as_bytes()


def _compose(review: Review, rows: list[_Row]) -> Digest:
    states = Counter(r.state for r in rows)
    return Digest(
        review.period,
        review.channel,
        review.mode,
        len(rows),
        sum(r.attempts for r in rows),
        states["confirmed"],
        states["accepted"],
        states["unknown"],
        states["failed"],
        states["untouched"],
        sum(r.state == "confirmed" and r.message.version == 3 for r in rows),
        _wire(review, rows, states),
    )


class DigestRelay(RelayQueue):
    """Same isolated source journal, distinct report permissions and one-way handoff table."""

    _name = "synthetic-summaries-v1.sqlite"
    _app_id = 0x504E5233
    _tables = {
        **RelayQueue._tables,
        "settings": """CREATE TABLE settings(
        channel TEXT REFERENCES permissions, frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly')),
        generation INTEGER NOT NULL, revision INTEGER NOT NULL, since INTEGER NOT NULL,
        mode TEXT NOT NULL CHECK(mode IN ('off','brief','detail')),
        PRIMARY KEY(channel,frequency),CHECK(channel='email' OR mode<>'detail')) STRICT""",
        "reports": """CREATE TABLE reports(
        period TEXT NOT NULL, channel TEXT NOT NULL REFERENCES permissions, generation INTEGER NOT NULL,
        revision INTEGER NOT NULL, handed INTEGER NOT NULL, fingerprint BLOB NOT NULL,
        PRIMARY KEY(period,channel)) STRICT""",
    }

    def __init__(self, folder: Path):
        super().__init__(folder)
        self._reviews: dict[tuple[Period, Channel], Review] = {}

    @staticmethod
    @override
    def _disable(db: sqlite3.Connection) -> None:
        RelayQueue._disable(db)
        db.execute("UPDATE settings SET mode='off',revision=revision+1")

    def configure_report(
        self, channel: Channel, frequency: Frequency, mode: Mode, at: datetime
    ) -> bool:
        if (
            type(channel) is not str
            or channel not in CHANNELS
            or type(frequency) is not str
            or frequency not in ("daily", "weekly")
            or type(mode) is not str
            or mode not in ("off", "brief", "detail")
            or (channel == "phone" and mode == "detail")
        ):
            raise ValueError("未核准的报告格式")
        with self._at(at) as db:
            bound = db.execute(
                "SELECT generation FROM permissions WHERE channel=? AND since IS NOT NULL",
                (channel,),
            ).fetchone()
            if not bound:
                return False
            return bool(
                db.execute(
                    """INSERT INTO settings VALUES(?,?,?,1,?,?)
              ON CONFLICT(channel,frequency) DO UPDATE SET mode=excluded.mode,since=excluded.since,
               generation=excluded.generation,revision=revision+1
               WHERE generation!=excluded.generation OR mode!=excluded.mode""",
                    (channel, frequency, bound[0], second(at), mode),
                ).rowcount
            )

    @classmethod
    def _permission(
        cls,
        db: sqlite3.Connection,
        period: Period,
        channel: Channel,
        stamp: int,
        identity: Identity,
    ) -> Review | None:
        if (
            type(period) is not Period
            or type(channel) is not str
            or channel not in CHANNELS
            or type(identity) is not Identity
            or not second(period.end) <= stamp < second(period.end) + 86400
        ):
            return None
        row = db.execute(
            """SELECT s.* FROM settings s JOIN permissions p USING(channel,generation)
            WHERE s.channel=? AND frequency=? AND p.since<? AND s.since<? AND mode!='off'
            AND NOT EXISTS(SELECT 1 FROM reports WHERE period=? AND channel=s.channel)""",
            (channel, period.frequency, second(period.start), second(period.start), period.value),
        ).fetchone()
        if not row or (row["mode"] == "detail" and identity is not Identity.VERIFIED):
            return None
        authority = cls._dispatch_revision(db, channel, stamp, detail=row["mode"] == "detail")
        if authority is None:
            return None
        return Review(
            period, channel, row["mode"], row["generation"], row["revision"], stamp, authority
        )

    def prepare(
        self, period: Period, channel: Channel, at: datetime, identity: Identity = Identity.ABSENT
    ) -> Review | None:
        if type(period) is not Period or type(channel) is not str:
            return None
        self._reviews.pop((period, channel), None)
        with self._at(at) as db:
            check = self._permission(db, period, channel, second(at), identity)
            if not check or not _visible(db, check):
                return None
            self._reviews[period, channel] = check
            return check

    def hand_report(
        self, review: Review, at: datetime, identity: Identity = Identity.ABSENT
    ) -> Digest | None:
        """Output stays in memory. A crash after COMMIT cannot reissue a report."""
        if (
            type(review) is not Review
            or type(review.period) is not Period
            or type(review.channel) is not str
        ):
            return None
        key = (review.period, review.channel)
        if self._reviews.get(key) is not review:
            return None
        del self._reviews[key]
        with self._at(at) as db:
            stamp = second(at)
            current = self._permission(db, *key, stamp, identity)
            if (
                not current
                or current.generation != review.generation
                or current.revision != review.revision
                or current.authority != review.authority
                or current.mode != review.mode
                or not review.prepared <= stamp < review.prepared + 60
            ):
                return None
            rows = _visible(db, current)
            if not rows:
                return None
            result = _compose(current, rows)
            db.execute(
                "INSERT INTO reports VALUES(?,?,?,?,?,?)",
                (
                    current.period.value,
                    current.channel,
                    current.generation,
                    current.revision,
                    stamp,
                    sha256(result.content).digest(),
                ),
            )
            return result

    def issued(self) -> int:
        return self._db.execute("SELECT count(*) FROM reports").fetchone()[0]
