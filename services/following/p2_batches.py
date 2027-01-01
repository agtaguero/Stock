"""B-ROLL/1. Two synthetic days, redacted update windows and a separate receipt clock."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from enum import StrEnum
from typing import Literal

from services.market.instruments import SHANGHAI

BUY = datetime(2026, 12, 31, 14, 54, tzinfo=SHANGHAI)
SELL = datetime(2027, 1, 4, 9, 30, tzinfo=SHANGHAI)
HOLIDAY = datetime.combine(date(2027, 1, 1), time(9, 30), SHANGHAI)
GAP = int((SELL - BUY).total_seconds())
NEW_YEAR = int((HOLIDAY - BUY).total_seconds())
CHANNELS = ("phone", "email")
GRANTS = ("none", "phone", "email", "both")
LATENCY = {"phone": (10, 18), "email": (40, 46)}
CONNECT = {
    "open": 0,
    "just": 19,
    "exact": 20,
    "changed": 21,
    "batch": 51,
    "cancel": 90,
    "confirmed": 135,
    "close": 360,
    "holiday": NEW_YEAR,
    "next": GAP,
    "stale": GAP + 81,
    "down": None,
    "no_phone": 0,
    "late": 0,
}


class RollMessage(StrEnum):
    """A fixed window may be shorter than the validity of the original application."""

    BUY_ORDER = "E1.1"
    BUY_PART = "E1.2"
    BUY_CANCEL = "E1.3"
    BUY_CLOSE = "E1.4"
    SELL_ORDER = "E2.1"
    SELL_PART = "E2.2"
    SELL_CLOSE = "E2.3"

    @property
    def plan(self) -> str:
        return self.value[:2]

    @property
    def version(self) -> int:
        return int(self.value[-1])

    @property
    def subscription(self) -> datetime:
        return BUY if self.plan == "E1" else SELL

    @property
    def start(self) -> datetime:
        return self.subscription + timedelta(seconds=_SLOTS[self][0])

    @property
    def end(self) -> datetime:
        return self.subscription + timedelta(seconds=_SLOTS[self][1])


_SLOTS = {
    RollMessage.BUY_ORDER: (0, 21),
    RollMessage.BUY_PART: (51, 81),
    RollMessage.BUY_CANCEL: (90, 107),
    RollMessage.BUY_CLOSE: (135, 360),
    RollMessage.SELL_ORDER: (0, 81),
    RollMessage.SELL_PART: (111, 361),
    RollMessage.SELL_CLOSE: (361, 1500),
}


class Update(StrEnum):
    ORDER = "order"
    BATCH = "batch"
    CANCELLING = "cancelling"
    CANCELLED = "cancelled"
    FILLED = "filled"
    FINISHED = "finished"


# Templates deliberately accept no message body, account or financial detail.
REDACTED = {
    Update.ORDER: "模拟委托生效，尚未成交。",
    Update.BATCH: "模拟部分成交，仍有余量。",
    Update.CANCELLING: "已申请撤销余量，仍可能成交。",
    Update.CANCELLED: "已确认撤销余量，保留已成交部分。",
    Update.FILLED: "模拟委托已全部成交。",
    Update.FINISHED: "撤单确认前已全部成交，无余量可撤。",
}


@dataclass(frozen=True, slots=True)
class Fill:
    available: int
    quantity: int
    price: int
    fee: int


@dataclass(frozen=True, slots=True)
class Batch:
    key: str
    start: int
    until: int
    state: Update
    used: int
    shares: int
    average4: int | None
    remaining: int
    released: int
    position: int
    change: str

    def preview(self) -> str:
        return f"B 队 · 模拟 · {self.key}　{REDACTED[self.state]}"


def batches(
    day: Literal["E1", "E2"], size: int, initial: int, fills: tuple[Fill, ...]
) -> tuple[Batch, ...]:
    """Coalesce 30s from the first fill, flush on cancellation or terminal confirmation.

    Suppress a stale revision at the first new observation, even if the next summary
    is still collecting evidence. The end of a slot is never an allowed dispatch.
    """
    buy = day == "E1"
    expected = (21, 46, 81, 107) if buy else (81, 361)
    if (
        day not in ("E1", "E2")
        or type(size) is not int
        or type(initial) is not int
        or type(fills) is not tuple
        or not all(type(f) is Fill for f in fills)
        or tuple(f.available for f in fills) != expected
        or any(
            any(type(n) is not int for n in (f.available, f.quantity, f.price, f.fee))
            or f.quantity != 100
            or not 900 <= f.price <= 1100
            or f.fee < 0
            for f in fills
        )
        or (buy and (initial != 0 or size < 400 or size % 100))
        or (not buy and (initial != 400 or size != 200))
    ):
        raise ValueError("只接收原队两笔计划的完整模拟成交")
    start = 0 if buy else GAP
    result: list[Batch] = []
    prior = initial

    def emit(at: int, end: int, state: Update, count: int):
        nonlocal prior
        completed = fills[:count]
        shares = sum(f.quantity for f in completed)
        total = sum(f.quantity * f.price for f in completed)
        average = (total * 100 + shares // 2) // shares if shares else None
        position = initial + (shares if buy else -shares)
        released = size - shares if state == Update.CANCELLED else 0
        change = (
            "unchanged"
            if prior == position
            else "open"
            if prior == 0
            else "close"
            if position == 0
            else "increase"
            if position > prior
            else "decrease"
        )
        if (
            not at < end
            or position < 0
            or shares > size
            or result
            and result[-1].until > at + start
        ):
            raise ValueError("进度或持仓冲突")
        result.append(
            Batch(
                f"{day}.{len(result) + 1}",
                start + at,
                start + end,
                state,
                count,
                shares,
                average,
                size - shares - released,
                released,
                position,
                change,
            )
        )
        prior = position

    emit(0, fills[0].available, Update.ORDER, 0)
    first = fills[0].available + 30
    n = sum(f.available <= first for f in fills)
    emit(first, fills[n].available, Update.BATCH, n)
    if buy:
        emit(90, fills[-1].available, Update.CANCELLING, sum(f.available <= 90 for f in fills))
        emit(135, 360, Update.CANCELLED if size > 400 else Update.FINISHED, len(fills))
    else:
        emit(fills[-1].available, 1500, Update.FILLED, len(fills))
    return tuple(result)


@dataclass(frozen=True, slots=True)
class Proof:
    via: str
    sent: int
    delivered: int | None
    known: int | None


@dataclass(frozen=True, slots=True)
class Decision:
    reason: str
    via: str | None
    at: int | None


def proof(batch: Batch, link: str, via: str, renewed: str) -> Proof | None:
    """No data from observer fills. Conditional on an uninterrupted fixed subscription."""
    if link not in CONNECT or via not in CHANNELS or renewed not in GRANTS:
        raise ValueError("未登记的模拟许可或连接")
    connected = CONNECT[link]
    if connected is None or connected >= batch.until:
        return None
    if batch.start >= GAP and renewed not in (via, "both"):
        return None
    handoff = max(batch.start, connected)
    if link == "no_phone" and via == "phone":
        return Proof(via, handoff, None, None)
    elapsed, seen = LATENCY[via]
    known = handoff + seen
    if link == "late" and batch.state == Update.ORDER:
        known = 90 if batch.start == 0 else GAP + 361
    return Proof(via, handoff, handoff + elapsed, known)


def decide(order: Batch, link: str, renewed: str, mode: str, wait: int) -> Decision:
    if (
        order.state != Update.ORDER
        or order.key not in ("E1.1", "E2.1")
        or type(wait) is not int
        or wait not in (0, 1, 5, 15, 30)
        or mode not in ("phone", "email", "both")
        or not wait
        and mode != "both"
        or link not in CONNECT
        or renewed not in GRANTS
    ):
        raise ValueError("只按委托首版和固定场景起算")
    if not wait:
        return Decision("ready", "source", 0)
    options = []
    sent = False
    for priority, via in enumerate(CHANNELS):
        if mode not in ("both", via):
            continue
        p = proof(order, link, via, renewed)
        if p:
            sent = True
            if p.known is not None and p.delivered is not None:
                options.append((max(p.delivered + 60 * wait, p.known) - order.start, priority, via))
    if not options:
        return Decision("unknown" if sent else "no_notice", None, None)
    at, _, via = min(options)
    return Decision("ready" if at < (90 if order.key == "E1.1" else 361) else "expired", via, at)
