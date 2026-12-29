"""Symmetric reconciliation of two complete in-memory exports, independent of saved editions."""

from datetime import datetime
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


def compare_files(
    a: bytes, b: bytes, *, query: str = "", kind: IssueKind = "different", page: int = 1
) -> FileComparison:
    """Totals refer to all keys. Filter and page only the per-category details."""
    if not 1 <= page <= 1000:
        raise DailyImportError("页码超出待核范围。")
    requested = kind
    received = datetime.now(SHANGHAI)
    batch_a, left, span_a = _load(a, "A", received)
    batch_b, right, span_b = _load(b, "B", received)
    groups = {
        k: FileGroup(kind=k, count=0, matched=0, page=page if k == requested else 1, examples=[])
        for k in _CASES
    }
    fields = [FieldCounts(field=k, equal=0, different=0, missing=0) for k in _FIELDS]
    keys = sorted(left.keys() | right.keys())
    paired = 0
    for n, key in enumerate(keys, 1):
        if n % 256 == 0:
            sleep(0)
        first, second = left.get(key), right.get(key)
        issues: list[tuple[DailyField, int | None, int | None]] = []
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
            for field, x, y in zip(fields, _entries(first), _entries(second), strict=True):
                if x is None or y is None:
                    field.missing += 1
                    if category == "equal":
                        category = "incomplete"
                elif x != y:
                    field.different += 1
                    category = "different"
                else:
                    field.equal += 1
                    continue
                issues.append((field.field, x, y))
        group = groups[category]
        group.count += 1
        if not key[0].startswith(query):
            continue
        group.matched += 1
        if category in ("equal", "halted"):
            continue
        if (group.matched - 1) // PAGE_SIZE + 1 == group.page:
            group.examples.append(
                FileExample(
                    symbol=key[0],
                    date=key[1],
                    a=_state(left, key),
                    b=_state(right, key),
                    issues=[FieldIssue(field=k, a=x, b=y) for k, x, y in issues],
                )
            )
    if page > 1 and not groups[requested].examples:
        raise DailyImportError("页码超出待核范围。")
    return FileComparison(
        query=query,
        pageSize=PAGE_SIZE,
        a=span_a,
        b=span_b,
        identicalBytes=batch_a.sha256 == batch_b.sha256,
        sameFormatFamily=batch_a.format.split("-")[0] == batch_b.format.split("-")[0],
        union=len(keys),
        pairedTrades=paired,
        fields=fields,
        groups=list(groups.values()),
    )


def compare_envelope(
    data: bytes, *, query: str = "", kind: IssueKind = "different", page: int = 1
) -> FileComparison:
    # The IPC boundary builds one bounded request. There is no second upload
    # ticket, cross-window pairing, URL, pathname or retained copy of either file.
    size = int.from_bytes(data[:4], "big")
    if not 0 < size <= MAX_BYTES or not 0 < len(data) - 4 - size <= MAX_BYTES:
        raise DailyImportError("请选择两份非空且各自不超过 4 MiB 的本机日线文件。")
    return compare_files(data[4 : 4 + size], data[4 + size :], query=query, kind=kind, page=page)
