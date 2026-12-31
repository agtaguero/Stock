"""Symmetric reconciliation of two complete in-memory exports, independent of saved editions."""

from bisect import bisect_left
from dataclasses import dataclass
from datetime import datetime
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
from services.market.imports import MAX_BYTES, DailyBar, DailyImportError, ParsedBatch, parse_daily
from services.market.instruments import SHANGHAI

type Key = tuple[str, str]
type Index = dict[Key, DailyBar | None]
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


def _load(payload: bytes, side: str, received: datetime) -> tuple[ParsedBatch, Index, FileSpan]:
    try:
        batch = parse_daily(payload, now=received)
        if batch.adjustment == "unspecified":
            raise DailyImportError("请先确认文件为不复权日线，并补齐 adjustment 列。")
    except DailyImportError as exc:
        raise DailyImportError(f"文件 {side} · {exc}") from None

    # An explicit suspension, even with the same numbers, is never a traded bar.
    index: Index = dict.fromkeys(batch.suspended_keys)
    index.update(((row.symbol, row.trade_date.isoformat()), row) for row in batch.rows)
    days = [k[1] for k in index]
    info = FileSpan(
        format=batch.format,
        first=min(days),
        last=max(days),
        symbols=len({k[0] for k in index}),
        trades=len(batch.rows),
        suspended=batch.skipped_suspensions,
        duplicates=batch.duplicates,
        warnings=list(batch.warnings),
    )
    return batch, index, info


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


def _state(index: Index, key: Key) -> EntryState:
    if key not in index:
        return "absent"
    return "suspended" if index[key] is None else "traded"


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
    batch_a, left, span_a = _load(a, "A", received)
    batch_b, right, span_b = _load(b, "B", received)
    groups: dict[FileCase, list[ReportRow]] = {k: [] for k in _CASES}
    different = [0] * len(_FIELDS)
    missing = [0] * len(_FIELDS)
    paired = 0
    for n, key in enumerate(sorted(left.keys() | right.keys()), 1):
        if n % 256 == 0:
            sleep(0)
        first, second = left.get(key), right.get(key)
        issues: list[Issue] = []
        category: FileCase
        if key not in right:
            category = "onlyA"
        elif key not in left:
            category = "onlyB"
        elif first is None or second is None:
            category = "halted" if first is second else "conflict"
        else:
            paired += 1
            category = "equal"
            for index, (x, y) in enumerate(zip(_entries(first), _entries(second), strict=True)):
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
        groups[category].append(
            (key[0], key[1], _state(left, key), _state(right, key), tuple(issues))
        )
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
    size = int.from_bytes(data[:4], "big")
    if not 0 < size <= MAX_BYTES or not 0 < len(data) - 4 - size <= MAX_BYTES:
        raise DailyImportError("请选择两份非空且各自不超过 4 MiB 的本机日线文件。")
    return data[4 : 4 + size], data[4 + size :]


def prepare_envelope(data: bytes) -> ComparisonIndex:
    return prepare(*_split(data))


def compare_envelope(
    data: bytes, *, query: str = "", kind: IssueKind = "different", page: int = 1
) -> FileComparison:
    return compare_files(*_split(data), query=query, kind=kind, page=page)
