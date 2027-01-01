"""Phone and email formats for fixed SIM-RULES, B-WATCH, B-ROLL and B-TEST exercises.

These functions do not open sockets, read settings or accept addresses, links
or free text to publish. The only peer is a fixture in tests/performance.
Received bytes are not evidence of identity. A live connector would have to
authenticate each source separately before processing any receipt.
"""

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from email import policy
from email.errors import MessageError
from email.message import EmailMessage
from email.message import Message as Mail
from email.parser import BytesParser
from email.utils import format_datetime, parsedate_to_datetime
from hashlib import sha256
from typing import Literal

from services.foundation.rehearsal import second

from .p2_batches import RollMessage
from .p2_order_events import LABELS, Update
from .p2_queue import Handoff, Message, Watch

FROM = "simulator@stock.invalid"
TO = "test-box@stock.invalid"
TOPIC = "offline-lab"
_LIMIT = 16 * 1024
_ID = re.compile("[a-zA-Z0-9_-]{6,64}")
_LABELS = {
    **LABELS,
    Message.BUY_ORDER: ("买入委托生效", "尚未成交。模拟委托于 09:55 到期。"),
    Message.SELL_ORDER: ("卖出委托生效", "尚未成交。模拟委托于 09:55 到期。"),
    Message.BUY_CLOSE: ("买入委托已结束", "本次模拟买入已成交，原委托提示失效。"),
    Message.SELL_CLOSE: ("卖出委托已结束", "本次模拟卖出部分成交，剩余已撤销。原委托提示失效。"),
    Message.BUY_CORRECTION: ("更正 M9.2", "补记委托结束时间为 09:55。保留原模拟成交。"),
    Message.SELL_CORRECTION: ("更正 M10.2", "补记余量撤销时间为 09:55。保留原模拟成交。"),
    RollMessage.BUY_ORDER: ("买入委托生效", "尚未成交，本次模拟申请于 14:55:30 截止。"),
    RollMessage.BUY_PART: ("部分买入", "仍有余量，原委托提示失效。"),
    RollMessage.BUY_CANCEL: ("撤单中", "已申请撤销余量，仍可能成交。"),
    RollMessage.BUY_CLOSE: ("买入已结束", "撤单流程结束，保留所有已发生的模拟成交。"),
    RollMessage.SELL_ORDER: ("卖出委托生效", "尚未成交，本次模拟申请于 09:36:01 截止。"),
    RollMessage.SELL_PART: ("部分卖出", "仍有余量，原委托提示失效。"),
    RollMessage.SELL_CLOSE: ("卖出已结束", "原队模拟委托已全部成交。"),
    Watch.RISK: ("依据失效", "依据复核未通过，暂停模拟方案。"),
    Watch.EXIT: ("模拟方案退出", "替代 W19.1。尚无卖出成交证据。"),
}


class Invalid(ValueError):
    """An unrecognized body cannot advance the test ledger."""

    def __init__(self):
        super().__init__("本轮未取得可核对的测试回执")


def _require(condition: bool) -> None:
    if not condition:
        raise Invalid()


def _code(scope: str, value: str) -> str:
    # Namespace only, never a credential, signing key or authorization decision.
    return sha256(f"{scope}/{value}".encode("ascii")).hexdigest()[:32]


def _thread(ticket: Handoff, version: int) -> str:
    return "<" + _code(ticket.scope, f"{ticket.message.plan}.{version}") + "@stock.invalid>"


@dataclass(frozen=True, slots=True)
class Envelope:
    ticket: Handoff
    reference: str
    content: bytes
    sequence: str | None


def encode(ticket: Handoff) -> Envelope:
    if (
        type(ticket) is not Handoff
        or type(ticket.message) not in (Message, Watch, RollMessage, Update)
        or type(ticket.scope) is not str
        or not re.fullmatch("[0-9a-f]{32}", ticket.scope)
        or type(ticket.channel) is not str
        or ticket.channel not in ("phone", "email")
        or type(ticket.attempt) is not int
        or not 1 <= ticket.attempt <= 3
    ):
        raise Invalid()
    msg = ticket.message
    tag = msg.value
    ref = _code(ticket.scope, f"{ticket.channel}/{tag}/{ticket.attempt}")
    plan = "B-WATCH / 1.0 · TEST19" if isinstance(msg, Watch) else "SIM-RULES / M1"
    if type(msg) is RollMessage:
        plan = "B-ROLL / 1"
    if type(msg) is Update:
        plan = "B-TEST / 1.0 · TEST19"
    event, summary = _LABELS[msg]
    title = f"观潮 · B 队模拟 · {event}"
    span = f"{msg.start:%Y-%m-%d %H:%M} 至 {msg.end:%H:%M}（上海）"
    revision = msg.revision if type(msg) is Update else msg.version
    if type(msg) in (RollMessage, Update):
        span = f"{msg.start:%Y-%m-%d %H:%M:%S} 至 {msg.end:%H:%M:%S} 前（上海）"
    if ticket.channel == "phone":
        if type(msg) is Update:
            tag = f"{tag} 第 {revision} 版"
        sequence = _code(ticket.scope, msg.plan)
        body = dict(
            topic=TOPIC,
            title=title,
            sequence_id=sequence,
            message=f"测试 · {plan} · {tag} · 第 {ticket.attempt} 次\n{span}\n{summary}仅回顾。",
        )
        return Envelope(
            ticket,
            ref,
            json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode(),
            sequence,
        )
    mail = EmailMessage(policy=policy.SMTP)
    mail["From"] = FROM
    mail["To"] = TO
    mail["Date"] = format_datetime(msg.start)
    mail["Subject"] = title
    mail["Message-ID"] = _thread(ticket, msg.version)
    if type(msg) is Message and msg.version == 3:
        # Corrections are only eligible after the terminal message was received.
        mail["References"] = _thread(ticket, 2)
        mail["In-Reply-To"] = _thread(ticket, 2)
    elif msg is Update.CORRECTION:
        mail["References"] = _thread(ticket, Update.CANCELLED.version)
        mail["In-Reply-To"] = _thread(ticket, Update.CANCELLED.version)
    mail.set_content(
        f"观潮 · 仅限离线测试\n\nB 队模拟 · {plan}\n事件 {tag} · 第 {revision} 版\n"
        f"本条提醒有效期　{span}\n\n{summary}\n"
        "依据为合成实验记录。行情与消息均可能迟到，回看不会触发投递或交易。\n"
        "无个人收件人，无需回复。",
        charset="utf-8",
        cte="base64",
    )
    return Envelope(ticket, ref, mail.as_bytes(), None)


@dataclass(frozen=True, slots=True)
class Reply:
    ticket: Handoff
    state: Literal["accepted", "failed", "unknown"]
    provider_id: str | None = None


def _unique(items: list[tuple[str, object]]) -> dict:
    if len(items) != len(dict(items)):
        raise Invalid()
    return dict(items)


def _json(data: bytes) -> dict:
    _require(type(data) is bytes and 0 < len(data) <= _LIMIT)
    try:
        obj = json.loads(data.decode("utf-8"), object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise Invalid() from None
    if type(obj) is not dict:
        raise Invalid()
    return obj


def mobile_reply(ticket: Handoff, status: object, payload: bytes) -> Reply:
    """A matching ntfy-style response only confirms acceptance at the relay."""
    envelope = encode(ticket)
    _require(ticket.channel == "phone")
    if type(status) is int and status == 200:
        try:
            data = _json(payload)
            fields = _json(envelope.content)
            if (
                set(data) == set(fields) | {"id", "event", "time"}
                and all(data[k] == v for k, v in fields.items())
                and data["event"] == "message"
                and type(data["time"]) is int
                and second(ticket.message.start) <= data["time"] < second(ticket.message.end)
                and type(data["id"]) is str
                and _ID.fullmatch(data["id"])
            ):
                return Reply(ticket, "accepted", data["id"])
        except Invalid:
            pass
    return Reply(ticket, "unknown")


def mail_reply(ticket: Handoff, stage: Literal["recipient", "data"], status: object) -> Reply:
    """Strict closed SMTP profile. Only a known transient rejection is retryable."""
    encode(ticket)
    _require(ticket.channel == "email")
    if stage == "data" and type(status) is int and status == 250:
        return Reply(ticket, "accepted")
    if stage in ("recipient", "data") and type(status) is int and status in (450, 451, 452):
        return Reply(ticket, "failed")
    return Reply(ticket, "unknown")


def _header(part: Mail, field: str) -> str:
    items = part.get_all(field, [])
    if len(items) != 1:
        raise Invalid()
    return str(items[0])


def _dsn(envelope: Envelope, payload: bytes) -> datetime:
    """One success DSN for the test recipient and envelope, no attached original."""
    _require(type(payload) is bytes and 0 < len(payload) <= _LIMIT)
    mail = BytesParser(policy=policy.default.clone(raise_on_defect=True)).parsebytes(payload)
    _require(_header(mail, "From") == "postmaster@stock.invalid" and _header(mail, "To") == FROM)
    _header(mail, "Content-Type")
    _require(
        mail.get_content_type() == "multipart/report"
        and mail.get_param("report-type") == "delivery-status"
    )
    parts = mail.get_payload()
    if not isinstance(parts, list) or len(parts) != 2:
        raise Invalid()
    human, machine = parts
    if not isinstance(human, Mail) or not isinstance(machine, Mail):
        raise Invalid()
    _header(machine, "Content-Type")
    _require(
        human.get_content_type() == "text/plain"
        and machine.get_content_type() == "message/delivery-status"
    )
    blocks = machine.get_payload()
    if not isinstance(blocks, list) or len(blocks) != 2:
        raise Invalid()
    common, recipient = blocks
    if not isinstance(common, Mail) or not isinstance(recipient, Mail):
        raise Invalid()
    _require(_header(common, "Original-Envelope-Id") == envelope.reference)
    _require(_header(common, "Reporting-MTA") == "dns; stock.invalid")
    _require(_header(recipient, "Final-Recipient") == "rfc822; " + TO)
    _require(
        _header(recipient, "Action") == "delivered" and _header(recipient, "Status") == "2.0.0"
    )
    stamp = _header(recipient, "Last-Attempt-Date")
    instant = parsedate_to_datetime(stamp)
    _require(
        instant is not None
        and instant.utcoffset() is not None
        and format_datetime(instant) == stamp
    )
    return instant


@dataclass(frozen=True, slots=True)
class Reported:
    """A validated claim of arrival. Service acceptance must be checked separately."""

    received: datetime
    relay: str | None


def reported(ticket: Handoff, proof: bytes, seen: datetime) -> Reported:
    envelope = encode(ticket)
    relay = None
    try:
        if ticket.channel == "phone":
            # An independent test device receipt. Not a standard ntfy delivery guarantee.
            obj = _json(proof)
            relay = obj.get("relay")
            _require(type(relay) is str and _ID.fullmatch(relay) is not None)
            _require(
                type(obj.get("received")) is int
                and obj
                == {
                    "attempt": envelope.reference,
                    "relay": relay,
                    "event": "received",
                    "received": obj.get("received"),
                }
            )
            instant = datetime.fromtimestamp(obj["received"], UTC)
        else:
            instant = _dsn(envelope, proof)
        _require(second(ticket.message.start) <= second(instant) <= second(seen))
        return Reported(instant, relay)
    except (
        ValueError,
        MessageError,
        TypeError,
        IndexError,
        OverflowError,
        OSError,
        RecursionError,
    ):
        raise Invalid() from None


def delivered(ticket: Handoff, reply: Reply, proof: bytes, seen: datetime) -> datetime:
    """Only the controlled exercise supplies proofs. No open-ended email importer."""
    _require(type(reply) is Reply and reply.ticket == ticket and reply.state == "accepted")
    evidence = reported(ticket, proof, seen)
    _require(
        type(reply.provider_id) is type(evidence.relay) and reply.provider_id == evidence.relay
    )
    return evidence.received
