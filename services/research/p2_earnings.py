"""Only the fictional, model-eligible dataset of the A-team revision exercise.

DEMO05 and any user records are deliberately outside this input boundary.
Reports are cumulative CNY fen. Each single quarter retains all eight citations.
"""

from dataclasses import dataclass, replace
from datetime import date, timedelta
from typing import Literal

from services.market.fundamentals import Report, Timing, lookup

from .p2_reservations import EPOCH

FIELDS = ("revenue", "profit", "recurring", "cash")
PERIODS = (date(2026, 6, 30), date(2026, 9, 30))
SOURCE = "synthetic/earnings-1"
COMPANY = "FUND-X"
OPEN, PARTIAL, CORRECTED, CLOSE, WITHDRAWN = 100, 120, 128, 160, 180
type Version = Literal[1, 2]
type State = Literal["unseen", "original", "partial", "corrected", "withdrawn"]
type Verdict = Literal["keep", "reject", "undefined"]


def _at(n: int):
    return EPOCH + timedelta(seconds=n)


def _documents() -> tuple[Report, ...]:
    base = Timing(_at(80), _at(85), _at(99))
    reports = [
        Report(
            instrument_id=COMPANY,
            report_date=period,
            source=SOURCE,
            field=field,
            value_fen=value * 1_000_000,
            timing=base,
        )
        for period, values in zip(PERIODS, ((500, 50, 47, 45), (800, 90, 81, 82)), strict=True)
        for field, value in zip(FIELDS, values, strict=True)
    ]
    for idx, value, ready in [(5, 76, PARTIAL), (6, 64, CORRECTED)]:
        reports.append(
            replace(
                reports[idx],
                revision=2,
                supersedes=1,
                value_fen=value * 1_000_000,
                timing=Timing(_at(112), _at(115), _at(ready)),
            )
        )
    reports.append(
        replace(
            reports[-1],
            revision=3,
            supersedes=2,
            value_fen=None,
            timing=Timing(_at(175), _at(176), _at(WITHDRAWN)),
        )
    )
    return tuple(reports)


_DOCUMENTS = _documents()


@dataclass(frozen=True, slots=True)
class Quarter:
    revenue: int
    profit: int
    recurring: int
    cash: int

    @property
    def spread(self) -> int:
        return self.profit - self.recurring

    @property
    def verdict(self) -> Verdict:
        if self.revenue <= 0 or self.profit <= 0:
            return "undefined"
        return (
            "keep"
            if 10 * self.cash >= self.revenue and 5 * self.spread <= self.profit
            else "reject"
        )


@dataclass(frozen=True, slots=True)
class Snapshot:
    version: Version
    rows: tuple[Report, ...]

    @property
    def refs(self) -> tuple[str, ...]:
        return tuple(f"{i + 1}.{r.revision}" for i, r in enumerate(self.rows))

    def totals(self) -> tuple[int, ...]:
        result = tuple(r.value_fen for r in self.rows if type(r.value_fen) is int)
        if len(result) != 8:
            raise ValueError("累计财报的两组四项依据都须齐全")
        return result

    def quarter(self) -> Quarter:
        amounts = self.totals()
        return Quarter(*(q3 - half for q3, half in zip(amounts[4:], amounts[:4], strict=True)))


@dataclass(frozen=True, slots=True)
class View:
    status: State
    snapshot: Snapshot | None = None


def as_of(now: object) -> View:
    """Only release coherent versions. Never pair an amended profit with old deductions."""
    if type(now) is not int or not 0 <= now <= 365 * 86400:
        raise ValueError("演练时刻无效")
    if now < OPEN:
        return View("unseen")
    visible = []
    for period in PERIODS:
        for field in FIELDS:
            key = (COMPANY, period, SOURCE, field)
            report = lookup((r for r in _DOCUMENTS if r.key == key), _at(now))
            if report is None or not report.verified_history:
                return View("partial")
            if report.value_fen is None:
                return View("withdrawn")
            visible.append(report)
    revisions = tuple(r.revision for r in visible)
    if revisions == (1,) * 8:
        return View("original", Snapshot(1, tuple(visible)))
    if revisions == (1, 1, 1, 1, 1, 2, 2, 1):
        return View("corrected", Snapshot(2, tuple(visible)))
    return View("partial")


def frozen(version: Version) -> Snapshot:
    if type(version) is not int or version not in (1, 2):
        raise ValueError("版本须是登记的非布尔整数")
    result = as_of(OPEN if version == 1 else CORRECTED)
    if not result.snapshot or result.snapshot.version != version:
        raise ValueError("原始依据已变")
    return result.snapshot
