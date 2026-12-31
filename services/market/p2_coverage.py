"""M12 common-scope audit of one synthetic, pre-scheduled market scan."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from fractions import Fraction

from .instruments import Instrument, local
from .quality import Coverage, Observation, QuoteStream, coverage
from .sample_selection import ScoreRevision, Selection, select_as_of

TEAMS = frozenset(("A", "B", "C"))


@dataclass(frozen=True, slots=True)
class Report:
    event: Observation
    viewers: frozenset[str]


@dataclass(frozen=True, slots=True)
class ConfirmedHalt:
    """Separate same-day confirmation. No inference from a quote's status."""

    instrument_id: str
    confirmed_at: datetime
    viewers: frozenset[str]


@dataclass(frozen=True, slots=True)
class Scan:
    coverage: Coverage
    halts: tuple[str, ...]
    selection: Selection

    @property
    def coverage_bp(self) -> int | None:
        if not self.coverage.expected:
            return None
        return round(Fraction(self.coverage.qualified * 10_000, self.coverage.expected))


def _inspect(
    stock: Instrument, events: list[Observation], at: datetime
) -> tuple[str, ScoreRevision | None]:
    if not events:
        return "timeout", None
    stream = QuoteStream(stock, at.date())
    seen: dict[tuple[str, str], Observation] = {}
    for item in sorted(events, key=lambda e: (e.received_at, e.source, e.event_id)):
        key = item.source, item.event_id
        previous = seen.get(key)
        if previous is not None:
            # A retransmission must not replace the first receipt or change the value.
            if replace(item, received_at=previous.received_at) != previous:
                return "conflict", None
            continue
        seen[key] = item
        decision = stream.accept(item, at)
        if decision.quality not in ("ok", "duplicate"):
            return decision.quality, None
    event = stream.recent(at, max_age=timedelta(seconds=30))
    if event is None or event.price_fen is None:
        return "uncovered", None
    # The artificial price is just a deterministic test score, never a recommendation.
    score = ScoreRevision(
        stock.instrument_id, 1, event.price_fen, event.published_at, event.received_at, at
    )
    return "ok", score


def common_scan(
    roster: Iterable[Instrument],
    reports: Iterable[Report],
    halts: Iterable[ConfirmedHalt],
    *,
    as_of: datetime,
) -> Scan:
    """Check every requested listing, even if no reply arrived by the fixed deadline."""
    at = local(as_of)
    listings: dict[str, Instrument] = {}
    for stock in roster:
        if stock.instrument_id in listings or not stock.active_on(at.date()):
            raise ValueError("名录含重复或不在有效期的证券")
        listings[stock.instrument_id] = stock
    confirmed = {
        halt.instrument_id
        for halt in halts
        if TEAMS <= halt.viewers
        and halt.instrument_id in listings
        and local(halt.confirmed_at).date() == at.date()
        and halt.confirmed_at <= at
    }
    arrivals: dict[str, list[Observation]] = defaultdict(list)
    for report in reports:
        event = report.event
        if (
            TEAMS <= report.viewers
            and event.instrument_id in listings
            and event.instrument_id not in confirmed
            and local(event.received_at) <= at
        ):
            arrivals[event.instrument_id].append(event)

    statuses: dict[str, str] = {}
    scores: list[ScoreRevision] = []
    for identity, stock in listings.items():
        if identity not in confirmed:
            statuses[identity], score = _inspect(stock, arrivals[identity], at)
            if score is not None:
                scores.append(score)
    result = coverage(listings, statuses, confirmed_suspended=confirmed)
    selection = select_as_of(scores, as_of=at, limit=max(1, len(listings)))
    return Scan(result, tuple(sorted(confirmed)), selection)
