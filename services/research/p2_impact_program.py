"""Fixed pre-trade inputs only. No fill records, answers, account or model."""

from dataclasses import dataclass
from enum import StrEnum
from fractions import Fraction
from math import ceil


class Version(StrEnum):
    FIRST = "1.0"
    FIXED = "1.1"


@dataclass(frozen=True, slots=True)
class Snapshot:
    # Only data known before a simulated fill. Price impact is in basis points.
    size: int
    minute_volume: int
    half_spread: int = 20
    small: bool = False
    halted: bool = False
    at_limit: bool = False


@dataclass(frozen=True, slots=True)
class Outcome:
    impact: int | None
    reason: str


def estimate(version: Version, view: Snapshot) -> Outcome:
    """Reproduce a historical failure without ever passing it to live calculations."""
    if (
        type(version) is not Version
        or type(view) is not Snapshot
        or not all(type(x) is int for x in (view.size, view.minute_volume, view.half_spread))
        or not all(type(x) is bool for x in (view.small, view.halted, view.at_limit))
        or not 0 < view.size <= 10**7
        or not 0 <= view.minute_volume <= 10**9
        or not 0 <= view.half_spread <= 500
    ):
        return Outcome(None, "invalid")
    if view.halted and version is Version.FIXED:
        return Outcome(None, "halted")
    if view.at_limit:
        return Outcome(None, "limit")
    if not view.minute_volume:
        # Only the historical test path can replay this recorded exception.
        return Outcome(None, "division" if version is Version.FIRST and view.halted else "empty")
    if view.halted:
        return Outcome(None, "halted")
    if view.size * 5 > view.minute_volume:
        return Outcome(None, "capacity")
    # Integer bp. Round upward only once.
    extra = 34 if version is Version.FIXED and view.small else 0
    numerator = 400 * view.size
    return Outcome(
        view.half_spread + extra + (numerator + view.minute_volume - 1) // view.minute_volume,
        "estimate",
    )


TRADES = (
    Snapshot(500, 10000),
    Snapshot(1000, 10000),
    Snapshot(1500, 10000),
    Snapshot(500, 10000, small=True),
    Snapshot(1000, 10000, small=True),
    Snapshot(1500, 10000, small=True),
)
PROBES = (
    Snapshot(100, 0, halted=True),
    TRADES[4],
    TRADES[1],
    Snapshot(2000, 10000),
    Snapshot(2001, 10000),
    Snapshot(100, 10000, at_limit=True),
    Snapshot(100, 10000, halted=True),
    Snapshot(100, 0),
    Snapshot(0, 10000),
    Snapshot(100, -10000),
    Snapshot(100, 10000, -1),
    Snapshot(100, 80000),
    Snapshot(100, 40000),
    Snapshot(1000, 10000, 0),
)


def second_pass(view: Snapshot) -> int:
    """D's independently specified sensitivity check, for the six traded cases only."""
    if view.halted or view.at_limit or not 0 < view.size * 5 <= view.minute_volume:
        raise ValueError("独立复核需要有量的有效记录")
    # Express the participation rate in percentage points first. D uses
    # its own small-cap adjustment, so also require exact replay separately.
    participation = Fraction(100 * view.size, view.minute_volume)
    return ceil(4 * participation + view.half_spread + (38 if view.small else 0))
