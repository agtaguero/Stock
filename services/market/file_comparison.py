"""Symmetric reconciliation of two complete in-memory exports, independent of saved editions."""

from bisect import bisect_left
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import date, datetime
from functools import lru_cache
from heapq import merge
from operator import itemgetter
from time import sleep

from packages.contracts.local import (
    DailyField,
    EntryState,
    FieldCounts,
    FieldIssue,
    FileCase,
    FileComparison,
    FileExample,
    FileGroup,
    FileSpan,
    IssueKind,
)
from services.market.export_table import TableError, split_pair
from services.market.imports import DailyBar, DailyImportError, ParsedBatch, parse_daily
from services.market.instruments import SHANGHAI

type Key = tuple[str, str]
type Entry = tuple[Key, DailyBar | None]
_FIELDS: tuple[DailyField, ...] = (
    "openFen",
    "highFen",
    "lowFen",
    "closeFen",
    "preCloseFen",
    "volumeShares",
    "amountFen",
)
_CASES: tuple[FileCase, ...] = (
    "different",
    "incomplete",
    "conflict",
    "onlyA",
    "onlyB",
    "halted",
    "equal",
)
PAGE_SIZE = 20


def _load(payload: bytes, side: str, received: datetime) -> tuple[ParsedBatch, FileSpan]:
    try:
        batch = parse_daily(payload, now=received)
        if batch.adjustment == "unspecified":
            raise DailyImportError("请先确认文件为不复权日线，并补齐 adjustment 列。")
    except DailyImportError as exc:
        raise DailyImportError(f"文件 {side} · {exc}") from None

    dates = {row.trade_date for row in batch.rows}
    symbols = {row.symbol for row in batch.rows}
    first, last = min(dates).isoformat(), max(dates).isoformat()
    for symbol, day in batch.suspended_keys:
        symbols.add(symbol)
        first, last = min(first, day), max(last, day)
    info = FileSpan(
        format=batch.format,
        first=first,
        last=last,
        symbols=len(symbols),
        trades=len(batch.rows),
        suspended=batch.skipped_suspensions,
        duplicates=batch.duplicates,
        warnings=list(batch.warnings),
    )
    return batch, info


def _entries(bar: DailyBar) -> tuple[int | None, ...]:
    return (
        bar.open_fen,
        bar.high_fen,
        bar.low_fen,
        bar.close_fen,
        bar.pre_close_fen,
        bar.volume_shares,
        bar.amount_fen,
    )


def _ordered(batch: ParsedBatch, iso: Callable[[date], str]) -> Iterator[Entry]:
    # parse_daily already sorts and deduplicates before separating suspensions.
    trades = (((row.symbol, iso(row.trade_date)), row) for row in batch.rows)
    if not batch.suspended_keys:
        yield from trades
    else:
        halted = ((key, None) for key in batch.suspended_keys)
        yield from merge(trades, halted, key=itemgetter(0))


def _pairs(a: ParsedBatch, b: ParsedBatch) -> Iterator[tuple[Key, Entry | None, Entry | None]]:
    """Full outer join. A missing entry differs from an explicit suspension."""
    iso = lru_cache(maxsize=512)(date.isoformat)
    left, right = _ordered(a, iso), _ordered(b, iso)
    x, y = next(left, None), next(right, None)
    while x is not None or y is not None:
        if x is not None and (y is None or x[0] < y[0]):
            yield x[0], x, None
            x = next(left, None)
        elif y is not None and (x is None or y[0] < x[0]):
            yield y[0], None, y
            y = next(right, None)
        else:
            assert x is not None and y is not None
            yield x[0], x, y
            x, y = next(left, None), next(right, None)


def _state(entry: Entry | None) -> EntryState:
    if entry is None:
        return "absent"
    return "suspended" if entry[1] is None else "traded"


type Issue = tuple[DailyField, int | None, int | None]
type ReportRow = tuple[str, str, EntryState, EntryState, tuple[Issue, ...]]


def _validate_page(page: int) -> None:
    if not 1 <= page <= 1000:
        raise DailyImportError("页码超出待核范围。")


@dataclass(frozen=True, slots=True)
class ComparisonIndex:
    """Sorted keys and differences only. No raw bytes, names, paths or matched field values."""

    left: FileSpan
    right: FileSpan
    identical: bool
    paired: int
    totals: tuple[tuple[int, int], ...]
    groups: dict[FileCase, list[ReportRow]]

    def page(self, query: str = "", kind: IssueKind = "different", page: int = 1) -> FileComparison:
        _validate_page(page)
        groups = []
        for category, rows in self.groups.items():
            number = page if category == kind else 1
            # Instruments are ASCII. Two binary searches bound the exact prefix range.
            lo = bisect_left(rows, query, key=itemgetter(0)) if query else 0
            hi = bisect_left(rows, query + "\uffff", lo, key=itemgetter(0)) if query else len(rows)
            start = lo + (number - 1) * PAGE_SIZE
            if number > 1 and start >= hi:
                raise DailyImportError("页码超出待核范围。")
            examples = []
            if category not in ("equal", "halted"):
                for symbol, day, a, b, issues in rows[start : min(start + PAGE_SIZE, hi)]:
                    examples.append(
                        FileExample(
                            symbol=symbol,
                            date=day,
                            a=a,
                            b=b,
                            issues=[FieldIssue(field=k, a=x, b=y) for k, x, y in issues],
                        )
                    )
            groups.append(
                FileGroup(
                    kind=category, count=len(rows), matched=hi - lo, page=number, examples=examples
                )
            )
        return FileComparison(
            query=query,
            pageSize=PAGE_SIZE,
            a=self.left.model_copy(deep=True),
            b=self.right.model_copy(deep=True),
            identicalBytes=self.identical,
            sameFormatFamily=self.left.format.split("-")[0] == self.right.format.split("-")[0],
            union=sum(g.count for g in groups),
            pairedTrades=self.paired,
            fields=[
                FieldCounts(field=name, equal=self.paired - d - m, different=d, missing=m)
                for name, (d, m) in zip(_FIELDS, self.totals, strict=True)
            ],
            groups=groups,
        )


def prepare(a: bytes, b: bytes) -> ComparisonIndex:
    received = datetime.now(SHANGHAI)
    batch_a, span_a = _load(a, "A", received)
    batch_b, span_b = _load(b, "B", received)
    groups: dict[FileCase, list[ReportRow]] = {k: [] for k in _CASES}
    different = [0] * len(_FIELDS)
    missing = [0] * len(_FIELDS)
    paired = 0
    for n, (key, left, right) in enumerate(_pairs(batch_a, batch_b), 1):
        if n % 256 == 0:
            sleep(0)
        issues: list[Issue] = []
        category: FileCase
        if right is None:
            category = "onlyA"
        elif left is None:
            category = "onlyB"
        elif left[1] is None or right[1] is None:
            category = "halted" if left[1] is right[1] else "conflict"
        else:
            paired += 1
            category = "equal"
            first, second = _entries(left[1]), _entries(right[1])
            # Even identical tuples can contain two missing values.
            if first == second and None not in first:
                groups[category].append((key[0], key[1], "traded", "traded", ()))
                continue
            for index, (x, y) in enumerate(zip(first, second, strict=True)):
                if x is None or y is None:
                    missing[index] += 1
                    if category == "equal":
                        category = "incomplete"
                elif x != y:
                    different[index] += 1
                    category = "different"
                else:
                    continue
                issues.append((_FIELDS[index], x, y))
        groups[category].append((key[0], key[1], _state(left), _state(right), tuple(issues)))
    return ComparisonIndex(
        span_a,
        span_b,
        batch_a.sha256 == batch_b.sha256,
        paired,
        tuple(zip(different, missing, strict=True)),
        groups,
    )


def compare_files(
    a: bytes, b: bytes, *, query: str = "", kind: IssueKind = "different", page: int = 1
) -> FileComparison:
    """One-shot caller. The derived index is not retained."""
    _validate_page(page)
    return prepare(a, b).page(query, kind, page)


def _split(data: bytes) -> tuple[bytes, bytes]:
    try:
        return split_pair(data)
    except TableError:
        raise DailyImportError("请选择两份非空且各自不超过 4 MiB 的本机日线文件。") from None


def prepare_envelope(data: bytes) -> ComparisonIndex:
    return prepare(*_split(data))


def compare_envelope(
    data: bytes, *, query: str = "", kind: IssueKind = "different", page: int = 1
) -> FileComparison:
    return compare_files(*_split(data), query=query, kind=kind, page=page)
