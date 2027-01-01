"""UI15 offline fixture. Versioned fixed arithmetic, never runtime code or an account."""

from dataclasses import dataclass
from enum import StrEnum
from fractions import Fraction
from threading import RLock

from .p2_impact_program import PROBES, TRADES, Outcome, Snapshot, Version, estimate
from .p2_impact_program import second_pass as second_pass


@dataclass(frozen=True, slots=True)
class Mark:
    code: str
    view: Snapshot
    side: int
    arrival_fen: int
    fill_fen: int


# Artificial records. On either side, the mark is strictly an ex-post audit fact.
MARKS = (
    Mark("T01", TRADES[0], 1, 10000, 10044),
    Mark("T02", TRADES[1], -1, 10000, 9940),
    Mark("T03", TRADES[2], 1, 10000, 10080),
    Mark("T04", TRADES[3], -1, 10000, 9924),
    Mark("T05", TRADES[4], 1, 10000, 10100),
    Mark("T06", TRADES[5], -1, 10000, 9868),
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
    TestCase("停牌且无量", PROBES[0], Outcome(None, "halted")),
    TestCase("小盘样本", PROBES[1], Outcome(94, "estimate")),
    TestCase("平常交易", PROBES[2], Outcome(60, "estimate")),
    TestCase("参与率上界", PROBES[3], Outcome(100, "estimate")),
    TestCase("越过上界", PROBES[4], Outcome(None, "capacity")),
    TestCase("触及价格限制", PROBES[5], Outcome(None, "limit")),
    TestCase("停牌留有上轮量", PROBES[6], Outcome(None, "halted")),
    TestCase("无当分钟量", PROBES[7], Outcome(None, "empty")),
    TestCase("非正数量", PROBES[8], Outcome(None, "invalid")),
    TestCase("负成交量", PROBES[9], Outcome(None, "invalid")),
    TestCase("负半价差", PROBES[10], Outcome(None, "invalid")),
    TestCase("不足一基点", PROBES[11], Outcome(21, "estimate")),
    TestCase("精确整除", PROBES[12], Outcome(21, "estimate")),
    TestCase("价差为零", PROBES[13], Outcome(40, "estimate")),
)


class Purpose(StrEnum):
    RESEARCH = "research"
    WHAT_IF = "trial"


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
