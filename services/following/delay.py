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


@dataclass(frozen=True, slots=True)
class Confirmation:
    """Times relative to one order revision, in a single channel."""

    delivered: int
    known: int

    def __post_init__(self) -> None:
        if (
            type(self.delivered) is not int
            or type(self.known) is not int
            or not 0 <= self.delivered <= self.known
        ):
            raise ValueError("Invalid order or receipt time")

    def ready(self, minutes: int) -> int:
        if type(minutes) is not int or minutes not in (1, 5, 15, 30):
            raise ValueError("Invalid delay")
        return max(self.delivered + 60 * minutes, self.known)


def confirmed_starts(phone: Confirmation | None, email: Confirmation | None) -> tuple[Start, ...]:
    """Require both timestamps from the same channel before choosing the earlier start."""
    proofs = [s for s in (phone, email) if s is not None]
    return (Start(0, 0),) + tuple(
        Start(minutes, min((p.ready(minutes) for p in proofs), default=None))
        for minutes in (1, 5, 15, 30)
    )


def schedule(*, phone_received_s: int | None, email_received_s: int | None) -> tuple[Start, ...]:
    """For fixed examples in which proof and delivery are simultaneous."""

    def immediate(s: int | None) -> Confirmation | None:
        return None if s is None else Confirmation(s, s)

    return confirmed_starts(immediate(phone_received_s), immediate(email_received_s))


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
    starts = schedule(phone_received_s=phone_received_s, email_received_s=email_received_s)
    return _observe(quotes, limit_fen, stop_s, starts)


def compare_confirmed(
    quotes: tuple[Quote, ...],
    *,
    limit_fen: int,
    stop_s: int,
    phone: Confirmation | None,
    email: Confirmation | None,
) -> list[Observation]:
    """Never combine one channel's timestamp with another channel's proof."""
    if any(x is not None and type(x) is not Confirmation for x in (phone, email)):
        raise ValueError("Invalid delivery proof")
    return _observe(quotes, limit_fen, stop_s, confirmed_starts(phone, email))


def _observe(
    quotes: tuple[Quote, ...], limit_fen: int, stop_s: int, starts: tuple[Start, ...]
) -> list[Observation]:
    if type(limit_fen) is not int or type(stop_s) is not int or limit_fen <= 0 or stop_s <= 0:
        raise ValueError("Invalid order or receipt time")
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
