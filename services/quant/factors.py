"""Offline factors on strictly aligned samples. Percent fields are percentage points."""

from collections.abc import Sequence
from datetime import datetime, time, timedelta
from fractions import Fraction
from typing import TypedDict

from .datasets import SHANGHAI, Snapshot, instant, session
from .returns import comparable_prices, rounded, simple_returns


class PriceFactors(TypedDict):
    instrument_id: str
    raw_close_fen: list[int | None]
    comparable_close_yuan: list[float | None]
    share_multipliers: list[float]
    mean_price_yuan: float | None
    simple_returns_pct: list[float]
    return_pct: float | None
    momentum_pct: float | None
    volatility_pct: float | None
    gaps: list[dict[str, str]]


class VolumeFactor(TypedDict):
    minute: str
    minute_days: list[str]
    mean_volume_shares: float | None
    volume_shares: int | None
    partial_volume_shares: int | None
    volume_ratio: float | None
    gaps: list[dict[str, str]]


def price_factors(snapshot: Snapshot, instrument_id: str) -> PriceFactors:
    import numpy as np

    raw, adjusted, ratios, gaps = comparable_prices(snapshot, instrument_id)
    complete = [p for p in adjusted if p is not None]
    if len(complete) != len(adjusted):
        complete = []
    changes = simple_returns(complete)
    if len(raw) < 2:
        gaps.append({"field": "return", "reason": "insufficient_sessions"})
    # Use the whole requested window for the mean and momentum. An interior
    # gap must never silently turn a three-session study into a two-day one.
    interval = rounded(100 * (complete[-1] / complete[0] - 1)) if changes else None
    std = np.std(np.asarray(changes, dtype=np.float64), ddof=0) if changes else None
    return {
        "instrument_id": instrument_id,
        "raw_close_fen": raw,
        "comparable_close_yuan": [rounded(p) if p is not None else None for p in adjusted],
        "share_multipliers": [rounded(ratio) for ratio in ratios],
        "mean_price_yuan": rounded(sum(complete, Fraction()) / len(complete)) if complete else None,
        "simple_returns_pct": [rounded(100 * change) for change in changes],
        "return_pct": interval,
        "momentum_pct": interval,
        "volatility_pct": rounded(100 * float(std)) if std is not None else None,
        "gaps": gaps,
    }


def minute_volume(
    snapshot: Snapshot,
    instrument_id: str,
    days: Sequence[str],
    minute: str,
) -> VolumeFactor:
    """Current confirmed volume divided by the previous 20 same-minute observations."""
    if instrument_id not in snapshot.members:
        raise ValueError("instrument outside the frozen pool")
    clock = time.fromisoformat(minute)
    if clock.second or clock.microsecond or clock.tzinfo or minute != clock.isoformat():
        raise ValueError("expected minute start HH:MM:00")
    if len(days) != 21 or list(days) != sorted(set(days)):
        raise ValueError("expected 21 ordered trading sessions")
    field = f"volume_shares@{minute}"
    volumes = {
        row.session_date: row
        for row in snapshot.facts
        if row.instrument_id == instrument_id and row.field == field
    }
    end = datetime.combine(session(days[-1]), clock, SHANGHAI) + timedelta(minutes=1)
    gaps: list[dict[str, str]] = []
    history: list[int] = []
    current = partial = None
    for day in days:
        session(day)
        item = volumes.get(day)
        if day == days[-1] and end > instant(snapshot.as_of):
            if (
                item
                and item.quality == "incomplete_minute"
                and type(item.value) is int
                and item.value >= 0
            ):
                partial = item.value
            gaps.append({"day": day, "field": field, "reason": "incomplete_minute"})
        elif not item or item.quality != "ok" or type(item.value) is not int or item.value < 0:
            reason = item.quality if item and item.quality != "ok" else "missing_volume"
            gaps.append({"day": day, "field": field, "reason": reason})
        elif day == days[-1]:
            current = item.value
        else:
            history.append(item.value)
    baseline = Fraction(sum(history), 20) if len(history) == 20 else None
    if baseline == 0:
        gaps.append({"field": field, "reason": "zero_baseline"})
    return {
        "minute": minute,
        "minute_days": list(days),
        "mean_volume_shares": rounded(baseline) if baseline is not None else None,
        "volume_shares": current,
        "partial_volume_shares": partial,
        "volume_ratio": rounded(current / baseline) if current is not None and baseline else None,
        "gaps": gaps,
    }
