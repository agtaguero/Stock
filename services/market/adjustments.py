"""Independent share-basis checks for frozen, unadjusted P0 daily inputs."""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from fractions import Fraction

from .fundamentals import Timing
from .history import Record
from .instruments import Instrument, is_session, local


@dataclass(frozen=True, slots=True)
class ShareChange:
    """A verified share conversion. Cash distributions are outside this fixture."""

    instrument_id: str
    effective_at: datetime
    before: int
    after: int
    timing: Timing

    def __post_init__(self) -> None:
        if not self.instrument_id or not is_session(local(self.effective_at).date()):
            raise ValueError("权益变动缺少标的或生效交易日")
        if local(self.effective_at).time() > time(9, 30):
            raise ValueError("本例仅处理开盘前生效的股数变化")
        if any(type(n) is not int or n <= 0 for n in (self.before, self.after)):
            raise ValueError("权益变动股数须为正整数")


@dataclass(frozen=True, slots=True)
class Close:
    instrument_id: str
    day: date
    revision: int | None
    quality: str
    raw_fen: int | None
    shares_per_initial_share: Fraction
    comparable_fen: Fraction | None


def _visible(rows: Iterable[Record], cutoff: datetime) -> dict[tuple[str, date], Record]:
    """Resolve revisions from verified daily batches only after filtering by all clocks."""
    records: dict[tuple[str, date, int], Record] = {}
    for row in rows:
        if "minute" in row or "session_date" not in row:
            raise ValueError("复权需要经清单验证的不复权日线")
        day = date.fromisoformat(row["session_date"])
        if day > cutoff.date() or not all(
            local(datetime.fromisoformat(row[field])) <= cutoff
            for field in ("published_at", "received_at", "available_at")
        ):
            continue
        key = row["instrument_id"], day, row["revision"]
        if records.setdefault(key, row) != row:
            raise ValueError("同版日线存在冲突")
    return {(key[0], key[1]): records[key] for key in sorted(records)}


def comparable_closes(
    registry: Sequence[Instrument],
    sessions: Sequence[date],
    daily: Iterable[Record],
    changes: Iterable[ShareChange],
    *,
    as_of: datetime,
) -> tuple[Close, ...]:
    """Use a frozen historical registry, including listings delisted since the cutoff.

    For each active session, retain the raw price and share count relative to
    the first close. Re-express only research prices on the final share basis.
    Missing days and invalid prices are explicit, never carried forward.
    """
    cutoff = local(as_of)
    if (
        not sessions
        or tuple(sorted(set(sessions))) != tuple(sessions)
        or sessions[-1] > cutoff.date()
        or not all(is_session(d) for d in sessions)
    ):
        raise ValueError("须指定截至观察时点有序且不重复的交易日")
    days = _visible(daily, cutoff)
    actions: dict[str, dict[date, ShareChange]] = {}
    for change in changes:
        effective = local(change.effective_at)
        if effective > cutoff or not change.timing.visible(cutoff):
            continue
        events = actions.setdefault(change.instrument_id, {})
        if events.setdefault(effective.date(), change) != change:
            raise ValueError("同一标的同日的权益变动须先核对")
    result = []
    seen: set[str] = set()
    for stock in sorted(registry, key=lambda item: item.instrument_id):
        key = stock.instrument_id
        if key in seen:
            raise ValueError("证券名录存在重复身份")
        seen.add(key)
        active = [day for day in sessions if stock.active_on(day)]
        if not active:
            continue
        base = Fraction(1)
        ratios = {}
        # Crossing an ex-date matters even when its daily price was missing.
        events = sorted(actions.get(key, {}).items())
        i = 0
        for day in active:
            while i < len(events) and events[i][0] <= day:
                ex_date, change = events[i]
                if ex_date > active[0]:
                    base *= Fraction(change.after, change.before)
                i += 1
            ratios[day] = base
        for day in active:
            row = days.get((key, day))
            quality = row["quality"] if row else "missing_price"
            raw = row["close_fen"] if row else None
            result.append(
                Close(
                    key,
                    day,
                    row["revision"] if row else None,
                    quality,
                    raw,
                    ratios[day],
                    raw * ratios[day] / base if quality == "ok" and raw is not None else None,
                )
            )
    return tuple(result)
