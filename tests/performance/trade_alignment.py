"""Compare prices only after the two independent coverage checks. No wire or storage code."""

from collections import Counter
from datetime import datetime
from typing import Literal, Self

from pydantic import Field, model_validator

from services.market.instruments import Phase, phase

from .market_sampling import Check, Code, Record


class Trade(Record):
    """Optional terms for one reading. A provider's sequence is not an exchange match ID."""

    symbol: Code
    price: int
    tick: int
    unit: Literal["fen", "other", "unknown"]
    adjustment: Literal["raw", "adjusted", "unknown"]
    precision: Literal["second", "millisecond", "unknown"]
    origin: Literal["exchange", "provider", "unknown"]
    series: Code | None = None
    sequence: int | None = Field(default=None, ge=0)


class TradeCheck(Check):
    # Keep the ordinary coverage file format strict. A separate opt-in reader accepts
    # these details alongside the original readings, keyed by instrument, never by row.
    trades: list[Trade] = Field(default_factory=list, max_length=20_000)

    @model_validator(mode="after")
    def bound(self) -> Self:
        keys = {v.symbol for v in self.trades}
        if len(keys) != len(self.trades) or keys - {r.symbol for r in self.readings}:
            raise ValueError("成交重复或找不到对应观察")
        return self


REASONS = (
    "off_session",
    "missing_terms",
    "price_basis",
    "off_tick",
    "precision",
    "different_time",
    "no_common_id",
    "different_id",
)
BUCKETS = ("one", "two_to_four", "five_to_nine", "ten_plus")
CATEGORIES = (*REASONS, "equal", *BUCKETS)


def bucket(steps: int) -> str:
    """Group the absolute price gap in multiples of the common tick size."""
    if steps < 1:
        raise ValueError("价差至少相隔一个最小价位")
    if steps == 1:
        return "one"
    if steps < 5:
        return "two_to_four"
    return "five_to_nine" if steps < 10 else "ten_plus"


def classify(
    at: datetime, a: datetime, b: datetime, left: Trade | None, right: Trade | None
) -> str:
    """Only for the same symbol already qualified on both sides for the price check."""
    if not all(phase(t) == Phase.CONTINUOUS for t in (at, a, b)):
        return "off_session"
    if left is None or right is None:
        return "missing_terms"
    if left.symbol != right.symbol:
        raise ValueError("两侧证券不同")
    pair = (left, right)
    if left.tick != right.tick or any(
        t.unit != "fen" or t.adjustment != "raw" or t.tick <= 0 for t in pair
    ):
        return "price_basis"
    if any(t.price <= 0 or t.price % t.tick for t in pair):
        return "off_tick"
    resolution = {"millisecond": 1000, "second": 1_000_000}.get(left.precision)
    if (
        not resolution
        or left.precision != right.precision
        or a.microsecond % resolution
        or b.microsecond % resolution
    ):
        return "precision"
    if a != b:
        return "different_time"
    if any(
        t.origin != "exchange"
        or not t.series
        or t.series.casefold() in ("unknown", "unverified")
        or t.sequence is None
        for t in pair
    ):
        return "no_common_id"
    if left.series != right.series or left.sequence != right.sequence:
        return "different_id"
    return "equal" if left.price == right.price else "conflict"


def observe(counts: Counter[str], left: Check, right: Check, excluded: set[str]) -> None:
    if not isinstance(left, TradeCheck) or not isinstance(right, TradeCheck):
        raise ValueError("缺少成交检查格式")
    if left.at != right.at or left.index != right.index:
        raise ValueError("检查轮次不符")
    a = {v.symbol: v for v in left.trades}
    b = {v.symbol: v for v in right.trades}
    times = {r.symbol: r.source for r in right.readings}
    for row in left.readings:
        symbol = row.symbol
        if symbol in excluded:
            continue
        other = times.get(symbol)
        if row.source is None or other is None:
            raise ValueError("共同合格时间缺失")
        reason = classify(left.at, row.source, other, a.get(symbol), b.get(symbol))
        if reason == "conflict":
            reason = bucket(abs(a[symbol].price - b[symbol].price) // a[symbol].tick)
        counts[reason] += 1


def breakdown(counts: Counter[str], joint: int, expected: int) -> dict:
    if counts.total() != joint or joint > expected or counts.keys() - set(CATEGORIES):
        raise ValueError("成交对照未覆盖全部双路合格点")
    conflict = sum(counts[key] for key in BUCKETS)
    comparable = counts["equal"] + conflict
    return {
        "compared": comparable,
        "equal": counts["equal"],
        "equal_pct_of_expected": round(100 * counts["equal"] / expected, 5) if expected else None,
        "conflict": conflict,
        "absolute_ticks": {key: counts[key] for key in BUCKETS},
        "incomparable": joint - comparable,
        "reasons": {key: counts[key] for key in REASONS},
        "comparable_pct": round(100 * comparable / joint, 5) if joint else None,
        "conflict_pct": round(100 * conflict / comparable, 5) if comparable else None,
    }
