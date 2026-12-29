"""Gross price returns. Keep original fen and exact share conversion ratios."""

from collections.abc import Sequence
from fractions import Fraction
from itertools import pairwise

from .datasets import CLOSE, SPLIT, ShareChange, Snapshot

DECIMALS = 10


def rounded(value: Fraction | float) -> float:
    return float(round(value, DECIMALS))


def simple_returns(prices: Sequence[Fraction]) -> list[Fraction]:
    return [current / previous - 1 for previous, current in pairwise(prices)]


def comparable_prices(
    snapshot: Snapshot, instrument_id: str
) -> tuple[list[int | None], list[Fraction | None], list[Fraction], list[dict[str, str]]]:
    """Express pre-event prices in the final session's shares, including each split once."""
    if instrument_id not in snapshot.members:
        raise ValueError("instrument outside the frozen pool")
    by_day = {
        (row.session_date, row.field): row
        for row in snapshot.facts
        if row.instrument_id == instrument_id
    }
    gaps: list[dict[str, str]] = []
    raw: list[int | None] = []
    ratios: list[Fraction] = []
    shares = Fraction(1)
    for i, day in enumerate(snapshot.sessions):
        if i and (event := by_day.get((day, SPLIT))):
            if event.quality != "ok" or not isinstance(event.value, ShareChange):
                gaps.append(
                    {
                        "day": day,
                        "field": SPLIT,
                        "reason": event.quality if event.quality != "ok" else "unknown",
                    }
                )
            else:
                shares *= Fraction(event.value.after, event.value.before)
        ratios.append(shares)
        close = by_day.get((day, CLOSE))
        if close and close.quality == "ok" and type(close.value) is int and close.value > 0:
            raw.append(close.value)
        else:
            reason = close.quality if close and close.quality != "ok" else "missing_price"
            gaps.append({"day": day, "field": CLOSE, "reason": reason})
            raw.append(None)
    if any(gap["field"] == SPLIT for gap in gaps):
        # Unknown share changes make the reference basis itself unknowable.
        return raw, [None] * len(raw), [], gaps
    prices = [
        Fraction(fen, 100) * ratio / shares if fen is not None else None
        for fen, ratio in zip(raw, ratios, strict=True)
    ]
    return raw, prices, ratios, gaps
