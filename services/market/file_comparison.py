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
_EXAMPLES = 5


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


def compare_files(a: bytes, b: bytes) -> FileComparison:
    """Compare all keys, retaining at most five examples per nonmatching category."""
    received = datetime.now(SHANGHAI)
    batch_a, left, span_a = _load(a, "A", received)
    batch_b, right, span_b = _load(b, "B", received)
    groups = {k: FileGroup(kind=k, count=0, examples=[]) for k in _CASES}
    fields = [FieldCounts(field=k, equal=0, different=0, missing=0) for k in _FIELDS]
    keys = sorted(left.keys() | right.keys())
    paired = 0
    for n, key in enumerate(keys, 1):
        if n % 256 == 0:
            sleep(0)
        first, second = left.get(key), right.get(key)
        issues: list[tuple[DailyField, int | None, int | None]] = []
        kind: FileCase
        if key not in right:
            kind = "onlyA"
        elif key not in left:
            kind = "onlyB"
        elif first is None or second is None:
            kind = "halted" if first is second else "conflict"
        else:
            paired += 1
            kind = "equal"
            for field, x, y in zip(fields, _entries(first), _entries(second), strict=True):
                if x is None or y is None:
                    field.missing += 1
                    if kind == "equal":
                        kind = "incomplete"
                elif x != y:
                    field.different += 1
                    kind = "different"
                else:
                    field.equal += 1
                    continue
                issues.append((field.field, x, y))
        group = groups[kind]
        group.count += 1
        if kind not in ("equal", "halted") and len(group.examples) < _EXAMPLES:
            group.examples.append(
                FileExample(
                    symbol=key[0],
                    date=key[1],
                    a=_state(left, key),
                    b=_state(right, key),
                    issues=[FieldIssue(field=k, a=x, b=y) for k, x, y in issues],
                )
            )
    return FileComparison(
        a=span_a,
        b=span_b,
        identicalBytes=batch_a.sha256 == batch_b.sha256,
        sameFormatFamily=batch_a.format.split("-")[0] == batch_b.format.split("-")[0],
        union=len(keys),
        pairedTrades=paired,
        fields=fields,
        groups=list(groups.values()),
    )


def compare_envelope(data: bytes) -> FileComparison:
    # The IPC boundary builds one bounded request. There is no second upload
    # ticket, cross-window pairing, URL, pathname or retained copy of either file.
    size = int.from_bytes(data[:4], "big")
    if not 0 < size <= MAX_BYTES or not 0 < len(data) - 4 - size <= MAX_BYTES:
        raise DailyImportError("请选择两份非空且各自不超过 4 MiB 的本机日线文件。")
    return compare_files(data[4 : 4 + size], data[4 + size :])
