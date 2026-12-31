"""Local-only source claims for a single offline CSV. Never persist these rows."""

import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta

from .export_table import TableError, read_table, table_fields
from .quote_evidence import COLUMNS, _observation, _stamp

_BASE = frozenset(COLUMNS.split(","))
_EXTRA = frozenset(("scope", "revision"))
_CLOCKS = ("available_at", "received_at", "published_at", "event_at")
type EventKey = tuple[str, datetime]


@dataclass(frozen=True, slots=True)
class FileSummary:
    rows: int
    events: int
    issues: tuple[tuple[str, int], ...]
    examples: tuple[tuple[int, tuple[str, ...]], ...]


class _Notes:
    def __init__(self) -> None:
        self.lines: dict[int, set[str]] = defaultdict(set)

    def add(self, line: int, *issues: str) -> None:
        if issues:
            self.lines[line].update(issues)

    def summary(self, rows: int, events: int) -> FileSummary:
        counts = Counter(reason for reasons in self.lines.values() for reason in reasons)
        examples = []
        for line in sorted(self.lines):
            reasons = self.lines[line]
            if not reasons.intersection(("private", "unknown_scope", "after_cutoff")):
                examples.append((line, tuple(sorted(reasons))))
                if len(examples) == 6:
                    break
        return FileSummary(rows, events, tuple(sorted(counts.items())), tuple(examples))


@dataclass(frozen=True, slots=True)
class Claim:
    line: int
    available: datetime
    scope: str
    precision: int
    revision: int
    last: str
    reference: str
    status: str
    basis: str
    issues: tuple[str, ...]

    @property
    def terms(self) -> tuple[str, ...]:
        return self.last, self.reference, self.status, self.basis


@dataclass(frozen=True, slots=True)
class Source:
    summary: FileSummary
    label: int | None
    events: dict[EventKey, Claim]


def _resolve(rows: list[Claim], notes: _Notes) -> Claim | None:
    """Deduplicate within a revision. A line number never chooses a different value."""
    versions: dict[int, Claim] = {}
    seen: set[tuple[int, str, int, tuple[str, ...]]] = set()
    failures: set[str] = set()
    for row in sorted(rows, key=lambda r: (r.available, r.line)):
        if row.precision != rows[0].precision:
            failures.add("mixed_precision")
        if row.scope != rows[0].scope:
            failures.add("mixed_scope")
        signature = row.revision, row.scope, row.precision, row.terms
        if signature in seen:
            notes.add(row.line, "duplicate")
            continue
        seen.add(signature)
        if row.terms != versions.setdefault(row.revision, row).terms:
            failures.add("revision_collision" if row.revision else "unversioned_change")
    if failures:
        for row in rows:
            notes.add(row.line, *failures)
        return None
    selected = versions[max(versions)]
    for version in versions.values():
        if version is not selected:
            notes.add(version.line, "superseded")
    if selected.revision > 1:
        notes.add(selected.line, "revision")
    return selected


def _ordered(groups: dict[EventKey, list[Claim]], notes: _Notes) -> dict[EventKey, Claim]:
    # Use first appearance for sequence checks. Neither a retransmission nor a
    # correction of an already known event can move its original arrival.
    first = {key: min(r.available for r in rows) for key, rows in groups.items()}
    same_time = Counter((key[0], stamp) for key, stamp in first.items())
    latest: dict[str, datetime] = {}
    events: dict[EventKey, Claim] = {}
    for key in sorted(groups, key=lambda k: (first[k], k)):
        symbol, event = key
        winner = _resolve(groups[key], notes)
        if winner is None:
            continue
        previous = latest.get(symbol)
        latest[symbol] = max(previous or event, event)
        if same_time[symbol, first[key]] > 1:
            notes.add(winner.line, "tied_availability")
        elif previous is not None and event < previous:
            notes.add(winner.line, "late_older_event")
        elif winner.available - event > timedelta(seconds=30):
            notes.add(winner.line, "reported_delay_over_30s")
        else:
            events[key] = winner
    return events


def _source(data: bytes, received: datetime, cutoff: datetime) -> Source:
    is_json, fields, records = read_table(data)
    names = set(fields)
    if is_json or len(fields) != len(names) or not _BASE <= names <= _BASE | _EXTRA:
        raise TableError("请使用纯行情 CSV 模板，可另附 scope 和 revision 两列。")
    notes = _Notes()
    source = None
    groups: dict[EventKey, list[Claim]] = defaultdict(list)
    incomplete: set[EventKey] = set()
    count = 0
    for line, values in enumerate(records, 2):
        count += 1
        try:
            row = table_fields(fields, values)
            scope = row.get("scope", "local")
            if scope in ("private", "unknown", ""):
                notes.add(line, "private" if scope == "private" else "unknown_scope")
                continue
            if scope not in ("common", "local"):
                raise TableError("范围标记无效")
            if "revision" in row and not re.fullmatch(r"[1-9][0-9]{0,8}", row["revision"]):
                raise TableError("版次须为一至九位正整数")
            observed = _observation(line, row, received)
            # The P1.9 parser already verifies clock ordering and host receipt.
            last_clock = observed.available or next(
                (_stamp(row[k]) for k in _CLOCKS if row[k]), None
            )
            if last_clock and last_clock > cutoff:
                notes.add(line, "after_cutoff")
                continue
            label, symbol = observed.stream
            number = int(label[3:])
            if source is not None and number != source:
                raise TableError("每份文件只允许一个来源标记")
            source = number
            notes.add(line, *observed.issues)
            if observed.event is None:
                continue
            key = symbol, observed.event
            if (
                observed.available is None
                or not row["received_at"]
                or not row["published_at"]
                or "calendar_unverified" in observed.issues
                or "outside_regular_match" in observed.issues
            ):
                # An undated correction cannot safely expose the older value.
                incomplete.add(key)
                continue
            event_text = row["event_at"].removesuffix("Z").removesuffix("+08:00")
            precision = len(event_text.partition(".")[2])
            groups[key].append(
                Claim(
                    line,
                    observed.available,
                    scope,
                    precision,
                    int(row.get("revision", 0)),
                    row["last_fen"],
                    row["pre_close_fen"],
                    row["status"],
                    row["adjustment"],
                    observed.issues,
                )
            )
        except TableError as exc:
            raise TableError(f"第 {line} 行，{exc}。") from None
    if not count:
        raise TableError("没有行情数据行。")
    for key in incomplete:
        for row in groups.pop(key, ()):
            notes.add(row.line, "incomplete_event_history")
    events = _ordered(groups, notes)
    return Source(notes.summary(count, len(events)), source, events)


def read_source(data: bytes, side: str, received: datetime, cutoff: datetime) -> Source:
    try:
        return _source(data, received, cutoff)
    except TableError as exc:
        raise TableError(f"文件 {side} · {exc}") from None
