"""Field-level checks for replaying a *single* approved instrument and session.

Input adapters must supply the field's own source time. A poll, a receipt and
the time of the last trade are different clocks. No function here infers a
trade from polling, synthesizes a missing quantity, or executes an order.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from enum import StrEnum

from .instruments import Instrument, Phase, is_session, local, phase


@dataclass(frozen=True, slots=True)
class Quantity:
    raw: int
    unit: str
    shares_per_lot: int | None = None

    @property
    def shares(self) -> int | None:
        if type(self.raw) is not int or self.raw < 0:
            return None
        if self.unit == "股":
            return self.raw
        size = self.shares_per_lot
        if self.unit == "手" and type(size) is int and size > 0:
            return self.raw * size
        return None


@dataclass(frozen=True, slots=True)
class Level:
    price_fen: int
    size: Quantity


@dataclass(frozen=True, slots=True)
class Book:
    """One snapshot, best bid and ask first."""

    bids: tuple[Level, ...]
    asks: tuple[Level, ...]

    def quality(self, tick_fen: int = 1) -> str:
        if not self.bids and not self.asks:
            return "empty"
        for levels, direction in ((self.bids, -1), (self.asks, 1)):
            last = None
            for level in levels:
                price = level.price_fen
                if not _valid_price(price, tick_fen) or not level.size.shares:
                    return "invalid_level"
                if last is not None and direction * (price - last) <= 0:
                    return "unordered"
                last = price
        if not self.asks:
            return "no_ask"
        if not self.bids:
            return "no_bid"
        return "crossed" if self.bids[0].price_fen >= self.asks[0].price_fen else "ok"


class Kind(StrEnum):
    REFERENCE = "reference"
    OPEN = "open"
    TRADE = "trade"
    CLOSE = "close"


def _matches(kind: Kind, stamp: datetime) -> bool:
    match kind:
        case Kind.REFERENCE:
            return phase(stamp) in (Phase.OPEN_AUCTION, Phase.CLOSE_AUCTION)
        case Kind.OPEN:
            return stamp.time() == time(9, 25)
        case Kind.TRADE:
            return phase(stamp) == Phase.CONTINUOUS
        case Kind.CLOSE:
            return stamp.time() == time(15)
    return False


def _valid_price(price: int | None, tick: int) -> bool:
    return type(price) is int and price > 0 and type(tick) is int and tick > 0 and price % tick == 0


@dataclass(frozen=True, slots=True, kw_only=True)
class Observation:
    instrument_id: str
    source: str
    event_id: str
    event_at: datetime | None
    published_at: datetime
    received_at: datetime
    price_fen: int | None
    # Suspension needs distinct evidence. No name, no price and no status
    # each mean something different.
    suspended: bool | None
    name: str | None = None
    kind: Kind = Kind.TRADE
    precision: str = "second"
    tick_fen: int = 1
    basis: str = "raw"
    unit: str = "分"
    cumulative: Quantity | None = None
    book: Book | None = None
    backfill: bool = False

    @property
    def status(self) -> str:
        if self.suspended is True:
            return "suspended"
        return "normal" if self.suspended is False else "unknown"

    @property
    def terms(self) -> tuple[Kind, str, int, str, str]:
        return self.kind, self.precision, self.tick_fen, self.basis, self.unit


@dataclass(frozen=True, slots=True)
class Decision:
    """Whether to advance the stream and what can be used from this observation."""

    event: Observation
    quality: str
    interval_shares: int | None = None
    book_quality: str = "unavailable"

    @property
    def strict_price_fen(self) -> int | None:
        if self.quality != "ok" or self.event.kind == Kind.REFERENCE:
            return None
        return self.event.price_fen

    @property
    def offered(self) -> tuple[Level, ...]:
        # A one-sided limit-up book does not provide sell-side liquidity.
        if self.strict_price_fen is not None and self.book_quality == "ok" and self.event.book:
            return self.event.book.asks
        return ()


class QuoteStream:
    """One session. Rejections do not move the event watermark or revive stale data."""

    def __init__(self, instrument: Instrument, day: date):
        if not is_session(day) or not instrument.active_on(day):
            raise ValueError("非该证券的有效交易日")
        self.instrument = instrument
        self.day = day
        self.latest: Observation | None = None
        self.reference: Observation | None = None
        self.conflicts: list[tuple[Observation, Observation]] = []
        self._seen: set[tuple[str, str]] = set()
        self._baseline: tuple[str, int] | None = None
        self._blocked = False
        self._last_status_at: datetime | None = None
        self._checked_at: datetime | None = None

    def interrupt(self) -> None:
        """Retain the last *dated* value for display, invalidate live uses."""
        self._blocked = True
        self._baseline = None

    @property
    def usable(self) -> Observation | None:
        return None if self._blocked else self.latest

    def recent(self, at: datetime, *, max_age: timedelta) -> Observation | None:
        """Last eligible continuous trade, aged from the source, never the poll."""
        checked = local(at)
        item = self.usable
        if (
            max_age < timedelta()
            or item is None
            or item.event_at is None
            or item.kind != Kind.TRADE
            or self._checked_at is None
            or checked < self._checked_at
            or checked.date() != self.day
            or phase(checked) != Phase.CONTINUOUS
            or checked - item.event_at > max_age
        ):
            return None
        return item

    def _interval(self, event: Observation) -> int | None:
        previous = self._baseline
        value = event.cumulative.shares if event.cumulative else None
        self._baseline = (event.source, value) if value is not None else None
        if previous is None or previous[0] != event.source or value is None or previous[1] > value:
            return None
        return value - previous[1]

    def accept(self, event: Observation, at: datetime, *, clock_ok: bool = True) -> Decision:
        """Validate at a trusted server time supplied by the replay clock."""
        if not clock_ok:
            self.interrupt()
            return Decision(event, "clock_untrusted")
        if (
            event.instrument_id != self.instrument.instrument_id
            or not event.source
            or not event.event_id
        ):
            return Decision(event, "wrong_identity")
        if event.backfill:
            return Decision(event, "backfill")
        if not isinstance(event.event_at, datetime):
            return Decision(event, "missing_time")
        try:
            stamp = local(event.event_at)
            published, received, checked = map(local, (event.published_at, event.received_at, at))
        except ValueError:
            return Decision(event, "invalid_time")
        if stamp.date() != self.day or checked.date() != self.day:
            return Decision(event, "wrong_session")
        if not stamp <= published <= received <= checked or (
            self._checked_at is not None and checked < self._checked_at
        ):
            return Decision(event, "invalid_time")
        if not _matches(event.kind, stamp):
            return Decision(event, "wrong_phase")
        key = (event.source, event.event_id)
        if key in self._seen:
            return Decision(event, "duplicate")
        if event.kind == Kind.TRADE and checked - stamp > timedelta(seconds=30):
            return Decision(event, "stale")
        if self._last_status_at is not None and stamp < self._last_status_at:
            return Decision(event, "out_of_order")
        if event.suspended is not False:
            self._last_status_at = stamp
            self.interrupt()
            return Decision(event, event.status)
        if event.price_fen is None:
            return Decision(event, "missing_price")
        if not _valid_price(event.price_fen, event.tick_fen):
            return Decision(event, "invalid_price")
        resolution = {"second": 1_000_000, "millisecond": 1_000}.get(event.precision)
        if (
            event.unit != "分"
            or event.basis != "raw"
            or not resolution
            or stamp.microsecond % resolution
        ):
            return Decision(event, "incomparable")
        reference = event.kind == Kind.REFERENCE
        previous = self.reference if reference else self.latest
        if previous and previous.event_at:
            if stamp < previous.event_at:
                return Decision(event, "out_of_order")
            if stamp == previous.event_at:
                if previous.terms != event.terms:
                    return Decision(event, "incomparable")
                self._seen.add(key)
                if previous.price_fen != event.price_fen:
                    self.conflicts.append((previous, event))
                    if not reference:
                        self.interrupt()
                    return Decision(event, "conflict")
                return Decision(event, "duplicate")
        self._seen.add(key)
        if reference:
            self.reference = event
            return Decision(event, "ok")
        self.latest = event
        self._checked_at = checked
        self._last_status_at = stamp
        self._blocked = False
        book_quality = "unavailable"
        if event.book and event.kind == Kind.TRADE:
            book_quality = event.book.quality(event.tick_fen)
        return Decision(event, "ok", self._interval(event), book_quality)


@dataclass(frozen=True, slots=True)
class Coverage:
    roster: int
    expected: int
    failures: tuple[tuple[str, str], ...]

    @property
    def qualified(self) -> int:
        return self.expected - len(self.failures)

    @property
    def percent(self) -> Decimal | None:
        return round(Decimal(self.qualified * 100) / self.expected, 2) if self.expected else None


def coverage(
    approved: Iterable[str],
    quality: Mapping[str, str],
    *,
    confirmed_suspended: Iterable[str] = (),
) -> Coverage:
    """One common roster and check instant. Only independent suspensions reduce scope."""
    roster = set(approved)
    expected = roster.difference(confirmed_suspended)
    failures = tuple(
        (symbol, quality.get(symbol, "uncovered"))
        for symbol in sorted(expected)
        if quality.get(symbol) != "ok"
    )
    return Coverage(len(roster), len(expected), failures)
