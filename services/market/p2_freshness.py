"""Inspect one completed day of declared trade clocks at fixed Shanghai times.

Local exercise only. No data, identifier or timestamp from the file is emitted.
A report can never approve a feed or grant a monitoring or trading permission.
"""

import json
import sys
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime
from itertools import groupby
from operator import attrgetter

from .export_table import MAX_BYTES, TableError, read_table, table_fields
from .import_calendar import session_number
from .instruments import SHANGHAI, local
from .quote_evidence import COLUMNS, _observation, _stamp

SECOND = 1_000_000
WINDOWS = ((570, 690), (780, 897))  # minute of day, half open, no auctions
RULES = ((1, 5), (5, 10), (30, 30))
_PERIODS = tuple(
    (minute, min(15, end - minute)) for start, end in WINDOWS for minute in range(start, end, 15)
)


def _instant(stamp: datetime) -> int:
    return ((stamp.hour * 60 + stamp.minute) * 60 + stamp.second) * SECOND + stamp.microsecond


@dataclass(frozen=True, slots=True)
class DayReading:
    event: int | None
    visible: int
    status: str
    reference: str
    price: str


# Only retained for the duration of one local comparison. A None denotes any
# ineligible check. The public result contains only statistics.
Trace = dict[int, list[DayReading | None]]


def _segment(stamp: int) -> int | None:
    for start, end in WINDOWS:
        if start * 60 * SECOND <= stamp < end * 60 * SECOND:
            return start
    return None


def _read(
    data: bytes, clock: datetime
) -> tuple[dict[int, list[DayReading]], Counter, list[int], tuple[tuple[str, str], date]]:
    is_json, fields, records = read_table(data)
    if is_json or sorted(fields) != sorted(COLUMNS.split(",")):
        raise TableError("只接受单份行情核对模板的 CSV 列。")
    scope = None
    events: dict[int, list[DayReading]] = {k: [] for k, _ in WINDOWS}
    totals = Counter()
    receive_us = []
    for line, values in enumerate(records, 2):
        try:
            row = table_fields(fields, values)
            obs = _observation(line, row, clock)
            day = date.fromisoformat(row["trade_date"])
            if (
                day >= clock.date()
                or not session_number(day)
                or "calendar_unverified" in obs.issues
            ):
                raise TableError("请使用日历已核对且早于今天的交易日")
            key = obs.stream, day
            if scope is not None and scope != key:
                raise TableError("每份文件只能包含一个来源、一只股票和一个交易日")
            scope = key
            totals["rows"] += 1
            if obs.available is None:
                totals["undated"] += 1
                continue
            available = _instant(obs.available)
            event = None if obs.event is None else _instant(obs.event)
            segment = _segment(available)
            if (
                obs.available.date() != day
                or segment is None
                or (event is not None and _segment(event) != segment)
            ):
                totals["outside"] += 1
                continue
            if "halted" in obs.issues:
                status = "halted"
            elif obs.issues:
                status = "incomplete"
            else:
                status = "priced"
            if event is not None and (received := _stamp(row["received_at"])) is not None:
                receive_us.append(_instant(received) - event)
            events[segment].append(
                DayReading(event, available, status, row["pre_close_fen"], row["last_fen"])
            )
            totals["placed"] += 1
        except TableError as exc:
            raise TableError(f"第 {line} 行，{exc}。") from None
    if scope is None:
        raise TableError("没有行情数据行。")
    return events, totals, receive_us, scope


def _ages(values: list[int]) -> dict[str, int] | None:
    """Nearest rank, in integer microseconds, including prices later judged old."""
    if not values:
        return None
    ordered = sorted(values)
    n = len(ordered)
    return {
        "count": n,
        "p50": ordered[(50 * n - 1) // 100],
        "p95": ordered[(95 * n - 1) // 100],
        "p99": ordered[(99 * n - 1) // 100],
        "maximum": ordered[-1],
    }


@dataclass(slots=True)
class _View:
    event: int = -1
    status: str = "absent"
    current: DayReading | None = None

    def accept(self, group: list[DayReading], totals: Counter, references: set[str]) -> None:
        # An earlier event delivered later cannot replace a newer trade. A tie
        # becomes ambiguous only when observed, never retroactively.
        newest = self.event
        unknown = False
        for row in group:
            if row.status == "priced":
                references.add(row.reference)
            if row.event is None:
                unknown = True
            elif row.event < self.event:
                totals["late"] += 1
            else:
                newest = max(newest, row.event)
        if len(group) > 1:
            totals["tied"] += len(group)
        if len(references) > 1:
            self.status = "conflict"
        elif unknown:
            # Without an event clock the update cannot be placed behind the
            # current quote. Require a new event before displaying a price.
            self.status = "incomplete"
        elif newest > self.event:
            self.status = group[0].status if len(group) == 1 else "conflict"
        elif any(row.event == self.event for row in group):
            self.status = "conflict"
        if self.status != "priced":
            self.current = None
        elif newest > self.event:
            self.current = group[0]
        self.event = newest

    def at(self, stamp: int, limit: int) -> tuple[str, int | None]:
        if self.status != "priced":
            return self.status, None
        age = stamp - self.event
        return ("fresh" if age <= limit * SECOND else "stale"), age


class _Counts:
    def __init__(self):
        self.counts = Counter()
        self.gap = 0
        self.longest = 0
        self.ages: list[int] = []

    def add(self, state: str, age: int | None) -> None:
        self.counts[state] += 1
        self.gap = 0 if state == "fresh" else self.gap + 1
        self.longest = max(self.gap, self.longest)
        if age is not None:
            self.ages.append(age)

    def report(self) -> dict:
        return {
            "due": sum(self.counts.values()),
            "fresh": self.counts["fresh"],
            "absent": self.counts["absent"],
            "incomplete": self.counts["incomplete"],
            "halted": self.counts["halted"],
            "conflict": self.counts["conflict"],
            "stale": self.counts["stale"],
            "longest": self.longest,
            "age_us": _ages(self.ages),
        }


def _fold(events: dict[int, list[DayReading]], totals: Counter, trace: Trace | None) -> list[dict]:
    full = {step: _Counts() for step, _ in RULES}
    spans: dict[int, list[dict]] = {step: [] for step, _ in RULES}
    references: set[str] = set()
    for start, end in WINDOWS:
        view = _View()
        # A pause never counts as an outage. Only the previous close
        # consistency check spans both continuous sessions.
        for counts in full.values():
            counts.gap = 0
        stream = groupby(
            sorted(events[start], key=attrgetter("visible")), key=attrgetter("visible")
        )
        incoming = next(stream, None)
        for minute, length in _PERIODS:
            if not start <= minute < end:
                continue
            current = {step: _Counts() for step, _ in RULES}
            for tick in range(minute * 60, (minute + length) * 60):
                stamp = tick * SECOND
                while incoming and incoming[0] <= stamp:
                    view.accept(list(incoming[1]), totals, references)
                    incoming = next(stream, None)
                for step, limit in RULES:
                    if tick % step == 0:
                        state, age = view.at(stamp, limit)
                        if trace is not None:
                            trace[step].append(view.current if state == "fresh" else None)
                        full[step].add(state, age)
                        current[step].add(state, age)
            for step, bucket in current.items():
                spans[step].append(bucket.report())
        # Last subsecond arrivals precede the session end but miss the
        # last whole-second check. Include them in the file diagnostics.
        while incoming:
            view.accept(list(incoming[1]), totals, references)
            incoming = next(stream, None)
    totals["reference_conflict"] = int(len(references) > 1)
    return [
        {"step": step, "limit": limit, "total": full[step].report(), "spans": spans[step]}
        for step, limit in RULES
    ]


def evaluate_day(
    data: bytes, clock: datetime, trace: Trace | None = None
) -> tuple[dict, tuple[tuple[str, str], date]]:
    events, totals, received, scope = _read(data, clock)
    profiles = _fold(events, totals, trace)
    return {
        "rows": totals["rows"],
        "placed": totals["placed"],
        "outside": totals["outside"],
        "undated": totals["undated"],
        "late": totals["late"],
        "tied": totals["tied"],
        "reference_conflict": bool(totals["reference_conflict"]),
        "receipt_us": _ages(received),
        "profiles": profiles,
        "observation_days": 0,
        "permission_granted": False,
    }, scope


def assess(data: bytes, *, now: datetime | None = None) -> dict:
    clock = local(now) if now is not None else datetime.now(SHANGHAI)
    report, _ = evaluate_day(data, clock)
    if now is None and datetime.now(SHANGHAI) < clock:
        raise TableError("本机时钟回退，请检查后重试。")
    return report


def main() -> int:
    try:
        result = assess(sys.stdin.buffer.read(MAX_BYTES + 1))
    except TableError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(json.dumps(result, allow_nan=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
