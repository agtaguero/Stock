"""Offline timing check for one fictional B-team buy plan. No orders or notifications."""

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class Quote:
    # Seconds since the simulated order became active. The feed has verified
    # the session, instrument, price basis and freshness before this check.
    event_s: int
    visible_s: int
    ask_fen: int
    tradable: bool = True


@dataclass(frozen=True)
class Observation:
    label: str
    start_s: int | None
    status: Literal["候选报价", "计划已失效", "送达未证实", "无合格报价"]
    quote: Quote | None = None


@dataclass(frozen=True)
class Start:
    minutes: int
    start_s: int | None

    @property
    def label(self) -> str:
        return f"+{self.minutes} 分钟" if self.minutes else "B 队"


def schedule(*, phone_received_s: int | None, email_received_s: int | None) -> tuple[Start, ...]:
    """Relative to this order only. Keep all four missing or late starts for the denominator."""
    receipts = [s for s in (phone_received_s, email_received_s) if s is not None]
    if any(type(s) is not int or s < 0 for s in receipts):
        raise ValueError("Invalid order or receipt time")
    first = min(receipts, default=None)
    return (Start(0, 0),) + tuple(
        Start(minutes, None if first is None else first + minutes * 60)
        for minutes in (1, 5, 15, 30)
    )


def compare(
    quotes: tuple[Quote, ...],
    *,
    limit_fen: int,
    stop_s: int,
    phone_received_s: int | None,
    email_received_s: int | None,
) -> list[Observation]:
    """Replay evidence for one simulated order up to, but excluding, its stop time.

    Only confirmed receipts for the same order revision count. A provider
    accepting a message gives no receipt. Each row is an independent scenario.
    """
    if type(limit_fen) is not int or type(stop_s) is not int or limit_fen <= 0 or stop_s <= 0:
        raise ValueError("Invalid order or receipt time")
    starts = schedule(phone_received_s=phone_received_s, email_received_s=email_received_s)
    if any(
        type(q.event_s) is not int
        or type(q.visible_s) is not int
        or type(q.ask_fen) is not int
        or type(q.tradable) is not bool
        or q.visible_s < q.event_s
        or q.ask_fen <= 0
        for q in quotes
    ):
        raise ValueError("Invalid quote or visibility time")
    # Stable ties follow the recorded input sequence. Do not sort by exchange
    # time alone, as that could prefer a late packet unavailable at the time.
    visible = sorted(quotes, key=lambda q: q.visible_s)

    def observe(label: str, start: int | None) -> Observation:
        if start is None:
            return Observation(label, None, "送达未证实")
        if start >= stop_s:
            return Observation(label, start, "计划已失效")
        for q in visible:
            if q.visible_s >= stop_s:
                break
            if q.event_s > start and q.tradable and q.ask_fen <= limit_fen:
                return Observation(label, start, "候选报价", q)
        return Observation(label, start, "无合格报价")

    return [observe(s.label, s.start_s) for s in starts]
