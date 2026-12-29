"""Versioned financial facts for the offline replay.

Date-only disclosure is retained as a date. The conservative next-session
rule is evaluated at query time, never by fabricating a publication clock.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from enum import StrEnum
from typing import Any

from .fixture import Listing
from .instruments import SHANGHAI, local, next_session

REPORT_FIELDS = (
    "instrument_id",
    "report_date",
    "source",
    "field",
    "value_fen",
    "revision",
    "supersedes",
    "published_at",
    "received_at",
    "available_at",
    "verified_history",
)
YI_FEN = 10_000_000_000


class View(StrEnum):
    ACTUAL = "actual"
    REBUILT = "rebuilt"
    REVIEW = "review"


@dataclass(frozen=True, slots=True)
class Timing:
    published_at: date | datetime
    received_at: datetime
    available_at: datetime

    def __post_init__(self) -> None:
        received = local(self.received_at)
        if local(self.available_at) < received:
            raise ValueError("校验可用不能早于首次取得")
        if isinstance(self.published_at, datetime):
            if local(self.published_at) > received:
                raise ValueError("资料尚未披露")
        elif self.published_at > received.date():
            raise ValueError("披露日晚于取得日")

    def disclosed(self, at: datetime) -> bool:
        cutoff = local(at)
        if isinstance(self.published_at, datetime):
            return self.published_at <= cutoff
        return next_session(self.published_at) <= cutoff.date()

    def visible(self, at: datetime) -> bool:
        return self.disclosed(at) and self.received_at <= at and self.available_at <= at


@dataclass(frozen=True, slots=True, kw_only=True)
class Report:
    """One source, accounting field and reporting period. Null denotes withdrawal."""

    instrument_id: str
    report_date: date
    source: str
    field: str
    value_fen: int | None
    timing: Timing
    revision: int = 1
    supersedes: int | None = None
    verified_history: bool = True

    def __post_init__(self) -> None:
        if any(
            not isinstance(v, str) or not v.strip() or len(v) > 96
            for v in (self.instrument_id, self.source, self.field)
        ):
            raise ValueError("财报须有证券、来源和字段")
        if type(self.revision) is not int or not 1 <= self.revision < 2**63:
            raise ValueError("无效的财报版本号")
        if self.supersedes is not None and type(self.supersedes) is not int:
            raise ValueError("无效的原始版本号")
        if self.supersedes != (self.revision - 1 or None):
            raise ValueError("修订须引用上一版")
        if self.value_fen is not None and (
            type(self.value_fen) is not int or not -(2**63) <= self.value_fen < 2**63
        ):
            raise ValueError("财务金额须精确到整数分")
        published = self.timing.published_at
        day = local(published).date() if isinstance(published, datetime) else published
        if type(self.report_date) is not date or self.report_date > day:
            raise ValueError("报告期不能晚于披露日")
        if type(self.verified_history) is not bool:
            raise ValueError("原始披露依据状态无效")

    @property
    def key(self) -> tuple[str, date, str, str]:
        return self.instrument_id, self.report_date, self.source, self.field

    def record(self) -> dict[str, Any]:
        pub = self.timing.published_at
        return dict(
            instrument_id=self.instrument_id,
            report_date=self.report_date.isoformat(),
            source=self.source,
            field=self.field,
            value_fen=self.value_fen,
            revision=self.revision,
            supersedes=self.supersedes,
            published_at=(local(pub) if isinstance(pub, datetime) else pub).isoformat(),
            received_at=local(self.timing.received_at).isoformat(),
            available_at=local(self.timing.available_at).isoformat(),
            verified_history=self.verified_history,
        )

    @classmethod
    def parse(cls, row: Mapping[str, Any]) -> "Report":
        if row.keys() != set(REPORT_FIELDS) or not all(
            isinstance(row[k], str)
            for k in ("published_at", "received_at", "available_at", "report_date")
        ):
            raise ValueError("财报列或日期格式无效")
        published = row["published_at"]
        return cls(
            instrument_id=row["instrument_id"],
            report_date=date.fromisoformat(row["report_date"]),
            source=row["source"],
            field=row["field"],
            value_fen=row["value_fen"],
            revision=row["revision"],
            supersedes=row["supersedes"],
            timing=Timing(
                date.fromisoformat(published)
                if len(published) == 10
                else datetime.fromisoformat(published),
                datetime.fromisoformat(row["received_at"]),
                datetime.fromisoformat(row["available_at"]),
            ),
            verified_history=row["verified_history"],
        )


class MissingEvidence(ValueError):
    """A revision or its historical disclosure could not be verified."""


def lookup(
    versions: Iterable[Report],
    as_of: datetime,
    *,
    view: View = View.ACTUAL,
    known_at: datetime | None = None,
) -> Report | None:
    """Select one *pre-authorised* fact. None means unknown at this cutoff.

    Later reviews use a separate knowledge clock, never the system wall clock.
    A visible withdrawal returns the withdrawing record, not the previous value.
    """
    cutoff = local(as_of)
    if not isinstance(view, View):
        raise ValueError("未知的时点口径")
    if view == View.ACTUAL:
        if known_at is not None:
            raise ValueError("前瞻记录不能指定事后取得时间")
        known = cutoff
    else:
        if known_at is None or local(known_at) < cutoff:
            raise ValueError("重建与复核须指定独立的资料截止时间")
        known = local(known_at)
    records: dict[int, Report] = {}
    for item in versions:
        if item.report_date > cutoff.date() or not item.timing.visible(known):
            continue
        if item != records.setdefault(item.revision, item):
            raise ValueError("同版财务资料存在冲突")
    if len({item.key for item in records.values()}) > 1:
        raise ValueError("一次只能查询同一来源、证券、报告期和字段")
    if view == View.REBUILT and records:
        if max(records) != len(records) or not all(r.verified_history for r in records.values()):
            raise MissingEvidence("缺少原始版本或披露证据，不能重建历史")
    for revision in sorted(records, reverse=True):
        item = records[revision]
        if view == View.REVIEW or item.timing.disclosed(cutoff):
            return item
    return None


def backfill_example() -> tuple[Report, Report]:
    """M09. Both versions were first obtained and checked in July."""
    received = datetime(2026, 7, 1, 10, tzinfo=SHANGHAI)

    def statement(month: int, day: int, value: int, revision: int) -> Report:
        return Report(
            instrument_id="DEMO-PIT",
            report_date=date(2025, 12, 31),
            source="fixture",
            field="归母净利润",
            value_fen=value * YI_FEN,
            revision=revision,
            supersedes=revision - 1 or None,
            timing=Timing(date(2026, month, day), received, received + timedelta(seconds=30)),
        )

    return statement(3, 20, 10, 1), statement(6, 10, 8, 2)


def quarterly(stock: Listing) -> tuple[Report, ...]:
    """Numbers shown in the stock profile and written to the financial batch."""
    pub = datetime(2026, 10, 28, 16, 15, tzinfo=SHANGHAI)
    timing = Timing(pub, pub + timedelta(seconds=3), pub + timedelta(seconds=8))
    original = tuple(
        Report(
            instrument_id=stock.symbol,
            report_date=date(2026, 9, 30),
            source="fixture",
            field=label,
            value_fen=milli_yi * (YI_FEN // 1000),
            timing=timing,
        )
        for label, milli_yi in (
            ("营业收入", 10000 + stock.seed * 290),
            ("归母净利润", 1000 + stock.seed * 27),
            ("经营现金流", 1000 + stock.seed * 30),
        )
    )
    if stock.symbol != "DEMO05":
        return original
    # An intraday update to just one field. Both immutable versions belong
    # in the batch; only the one visible at the user's cursor may be quoted.
    pub = datetime(2026, 12, 29, 11, 12, tzinfo=SHANGHAI)
    correction = replace(
        original[1],
        value_fen=185 * (YI_FEN // 100),
        timing=Timing(pub, pub + timedelta(seconds=3), pub + timedelta(seconds=8)),
        revision=2,
        supersedes=1,
    )
    return *original, correction
