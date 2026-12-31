"""UI15 offline fixture. Versioned fixed arithmetic, never runtime code or an account."""

from dataclasses import dataclass
from enum import StrEnum
from fractions import Fraction
from threading import RLock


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


@dataclass(frozen=True, slots=True)
class Mark:
    code: str
    view: Snapshot
    side: int
    arrival_fen: int
    fill_fen: int


# Artificial records. On either side, the mark is strictly an ex-post audit fact.
MARKS = (
    Mark("T01", Snapshot(500, 10000), 1, 10000, 10044),
    Mark("T02", Snapshot(1000, 10000), -1, 10000, 9940),
    Mark("T03", Snapshot(1500, 10000), 1, 10000, 10080),
    Mark("T04", Snapshot(500, 10000, small=True), -1, 10000, 9924),
    Mark("T05", Snapshot(1000, 10000, small=True), 1, 10000, 10100),
    Mark("T06", Snapshot(1500, 10000, small=True), -1, 10000, 9868),
)


def realized(row: Mark) -> int:
    if (
        type(row) is not Mark
        or any(type(v) is not int for v in (row.side, row.arrival_fen, row.fill_fen))
        or row.side not in (-1, 1)
        or min(row.arrival_fen, row.fill_fen) <= 0
    ):
        raise ValueError("合成成交无效")
    result = Fraction((row.fill_fen - row.arrival_fen) * row.side * 10000, row.arrival_fen)
    if result.denominator != 1:
        raise ValueError("示例计量要求整数基点")
    return int(result)


@dataclass(frozen=True, slots=True)
class TestCase:
    title: str
    view: Snapshot
    expected: Outcome


CHECKS = (
    TestCase("停牌且无量", Snapshot(100, 0, halted=True), Outcome(None, "halted")),
    TestCase("小盘样本", MARKS[4].view, Outcome(94, "estimate")),
    TestCase("平常交易", MARKS[1].view, Outcome(60, "estimate")),
    TestCase("参与率上界", Snapshot(2000, 10000), Outcome(100, "estimate")),
    TestCase("越过上界", Snapshot(2001, 10000), Outcome(None, "capacity")),
    TestCase("触及价格限制", Snapshot(100, 10000, at_limit=True), Outcome(None, "limit")),
    TestCase("停牌留有上轮量", Snapshot(100, 10000, halted=True), Outcome(None, "halted")),
    TestCase("无当分钟量", Snapshot(100, 0), Outcome(None, "empty")),
    TestCase("非正数量", Snapshot(0, 10000), Outcome(None, "invalid")),
    TestCase("负成交量", Snapshot(100, -10000), Outcome(None, "invalid")),
    TestCase("负半价差", Snapshot(100, 10000, -1), Outcome(None, "invalid")),
    TestCase("不足一基点", Snapshot(100, 80000), Outcome(21, "estimate")),
    TestCase("精确整除", Snapshot(100, 40000), Outcome(21, "estimate")),
    TestCase("价差为零", Snapshot(1000, 10000, 0), Outcome(40, "estimate")),
)


class Purpose(StrEnum):
    RESEARCH = "research"
    WHAT_IF = "trial"


def second_pass(view: Snapshot) -> int:
    """D's independently specified sensitivity check, for the six traded cases only."""
    if view.halted or view.at_limit or not 0 < view.size * 5 <= view.minute_volume:
        raise ValueError("独立复核需要有量的有效记录")
    # Express the participation rate in percentage points first. D uses
    # its own small-cap adjustment, so also require exact replay separately.
    from math import ceil

    participation = Fraction(100 * view.size, view.minute_volume)
    return ceil(4 * participation + view.half_spread + (38 if view.small else 0))


def validated() -> bool:
    if not all(estimate(Version.FIXED, t.view) == t.expected for t in CHECKS):
        return False
    for row in MARKS:
        observed = estimate(Version.FIXED, row.view).impact
        if (
            observed is None
            or abs(observed - realized(row)) > 20
            or abs(observed - second_pass(row.view)) > 4
        ):
            return False
    return True


@dataclass(frozen=True, slots=True, eq=False)
class Ticket:
    number: int
    purpose: Purpose
    sample: int


class Trial:
    """In-memory fixture. The only arguments are a purpose and a fixed row index.

    A reservation does not grant a later write. No files, external code or networking.
    """

    def __init__(self) -> None:
        self._lock = RLock()
        self._pending: dict[int, Ticket] = {}
        self._count = 0
        self._stopped = False
        self._approved = validated()
        self._ledger: list[tuple[str, int]] = []

    def prepare(self, version: Version, purpose: Purpose, sample: int) -> Ticket | None:
        with self._lock:
            if (
                self._stopped
                or not self._approved
                or version is not Version.FIXED
                or type(purpose) is not Purpose
                or type(sample) is not int
                or not 0 <= sample < len(MARKS)
                or self._count >= 64
            ):
                self._ledger.append(("refused", 0))
                return None
            self._count += 1
            t = Ticket(self._count, purpose, sample)
            self._pending[t.number] = t
            self._ledger.append(("queued", t.number))
            return t

    def commit(self, t: Ticket) -> Outcome | None:
        with self._lock:
            if (
                self._stopped
                or type(t) is not Ticket
                or type(t.number) is not int
                or self._pending.get(t.number) is not t
            ):
                self._ledger.append(("refused", 0))
                return None
            del self._pending[t.number]
            result = estimate(Version.FIXED, MARKS[t.sample].view)
            self._ledger.append(("complete", t.number))
            return result

    def stop(self) -> None:
        with self._lock:
            if self._stopped:
                return
            self._stopped = True
            self._ledger.extend(("cancelled", n) for n in self._pending)
            self._pending.clear()
            self._ledger.append(("stopped", 0))

    @property
    def ledger(self) -> tuple[tuple[str, int], ...]:
        with self._lock:
            return tuple(self._ledger)
