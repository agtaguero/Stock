"""Immutable inputs for the built-in P0 verification jobs.

A snapshot is materialised once. No price, membership, or corporate action
lookup during computation is allowed to consult a newer market directory.
"""

from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from json import dumps

SHANGHAI = timezone(timedelta(hours=8))
CLOSE = "close_fen"
MEMBER = "member"
SPLIT = "share_change"


def instant(value: str) -> datetime:
    moment = datetime.fromisoformat(value)
    if moment.utcoffset() is None:
        raise ValueError("a UTC offset is required")
    return moment.astimezone(SHANGHAI)


def session(value: str) -> date:
    day = date.fromisoformat(value)
    if day.isoformat() != value:
        raise ValueError("expected YYYY-MM-DD")
    return day


@dataclass(frozen=True, slots=True)
class ShareChange:
    """One effective share conversion, e.g. 1 old share becomes 2 new shares."""

    before: int
    after: int

    def __post_init__(self) -> None:
        if any(type(n) is not int or n < 1 for n in (self.before, self.after)):
            raise ValueError("positive integer share counts required")


@dataclass(frozen=True, slots=True, kw_only=True)
class Fact:
    """A revision of one day/field. The session is the effective day, not first receipt."""

    instrument_id: str
    session_date: str
    field: str
    value: int | str | ShareChange | None
    revision: int
    published_at: str
    received_at: str
    available_at: str
    quality: str = "ok"

    def __post_init__(self) -> None:
        if not self.instrument_id or not self.field or not self.quality:
            raise ValueError("empty fact identity or quality")
        if type(self.revision) is not int or self.revision < 1:
            raise ValueError("invalid revision")
        if self.value is not None and type(self.value) not in (str, int, ShareChange):
            raise ValueError("expected a fixed-point integer, text, share conversion or null")
        session(self.session_date)
        if instant(self.available_at) < instant(self.received_at):
            raise ValueError("validation before receipt")
        instant(self.published_at)

    def visible(self, cutoff: datetime) -> bool:
        return session(self.session_date) <= cutoff.date() and all(
            instant(stamp) <= cutoff
            for stamp in (self.published_at, self.received_at, self.available_at)
        )


@dataclass(frozen=True, slots=True)
class Snapshot:
    batch_id: str
    file_sha256: str | None
    as_of: str
    sessions: tuple[str, ...]
    members: tuple[str, ...]
    facts: tuple[Fact, ...]
    calendar_version: str
    rules_version: str

    @property
    def dataset_id(self) -> str:
        encoded = dumps(asdict(self), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        return sha256(encoded.encode()).hexdigest()


def freeze(
    facts: Iterable[Fact],
    *,
    batch_id: str,
    as_of: str,
    sessions: Sequence[str],
    members: Sequence[str],
    file_sha256: str | None = None,
    calendar_version: str = "explicit-sessions/v1",
    rules_version: str = "split-only/no-cost/v1",
) -> Snapshot:
    """Freeze a pre-authorised pool and its latest *visible* field revisions.

    The supplied pool is an explicit scope, never today's surviving instruments.
    Optional dated membership history restricts that scope as of the cutoff.
    Duplicate events have no effect. Conflicting equal revisions abort the snapshot.
    """
    cutoff = instant(as_of)
    days = tuple(sessions)
    if (
        not days
        or days != tuple(sorted(set(days)))
        or any(session(day) > cutoff.date() for day in days)
    ):
        raise ValueError("sessions must be distinct, ordered and no later than the cutoff")
    scope = set(members)
    if not batch_id or not scope or not all(scope):
        raise ValueError("a batch and a fixed pool are required")

    revisions: dict[tuple[str, str, str, int], Fact] = {}
    for item in facts:
        if item.instrument_id not in scope or not item.visible(cutoff):
            continue
        key = (item.instrument_id, item.session_date, item.field, item.revision)
        if item != revisions.setdefault(key, item):
            raise ValueError("conflicting facts with the same identity and revision")

    # Sorting by revision *after* visibility filtering prevents a newer, late
    # correction from hiding the last known version. Ties abort in any order.
    selected = {key[:3]: revisions[key] for key in sorted(revisions)}
    roster: dict[str, bool] = {}
    ordered = tuple(selected.values())
    for item in ordered:
        if item.field == MEMBER:
            roster[item.instrument_id] = item.quality == "ok" and item.value == 1
    pool = tuple(sorted(name for name in scope if roster.get(name, True)))
    return Snapshot(
        batch_id,
        file_sha256,
        cutoff.isoformat(),
        days,
        pool,
        ordered,
        calendar_version,
        rules_version,
    )
