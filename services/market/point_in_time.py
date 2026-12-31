"""Read a local daily history as it was recorded by one cutoff and edition.

This is a read-only audit surface. The local commit marker cannot establish
exchange publication time or grant permission to trade, notify or send a file.
"""

import json
from dataclasses import asdict, dataclass
from datetime import date, datetime, time
from hashlib import sha256
from typing import ClassVar, Literal

from sqlalchemy.engine import Connection

from packages.contracts.local import AsOfDay, AsOfQuery, AsOfReport, FileSource, ImportSummary
from services.foundation.storage import Store
from services.market.export_table import dated_symbol
from services.market.import_calendar import FIRST_YEAR, LAST_YEAR, session_number
from services.market.imports import DailyBar
from services.market.instruments import local

_FORMATS = {
    "csv": (("csv",), "declared-raw"),
    "tushare": (("tushare-json", "tushare-csv"), "daily-schema"),
    "baostock": (("baostock-csv",), "declared-raw"),
}


@dataclass(frozen=True, slots=True)
class Revision:
    edition: int
    file_sha: str
    format: str
    basis: str
    received_at: datetime
    checked_at: datetime
    committed_at: datetime


@dataclass(frozen=True, slots=True)
class VisibleDay:
    bar: DailyBar
    revision: Revision
    reference: Literal["missing", "unpaired", "matches", "different"]

    @property
    def trading_status(self) -> Literal["file-trading", "unknown"]:
        # Only BaoStock explicitly requires tradestatus=1 for a committed bar.
        return "file-trading" if self.revision.format == "baostock-csv" else "unknown"


@dataclass(frozen=True, slots=True)
class DailySnapshot:
    source: FileSource
    symbol: str
    start: date
    end: date
    as_of: datetime
    edition: int | None
    points: tuple[VisibleDay, ...]
    gaps: tuple[date, ...]
    scope: ClassVar[Literal["local-review"]] = "local-review"

    @property
    def digest(self) -> str:
        """Bind the exact inputs, per-day revisions, provenance and omissions."""
        # A 20-year file can back thousands of dates. Encode each receipt once.
        versions = {p.revision.edition: p.revision for p in self.points}
        content = json.dumps(
            {
                "schema": "local-daily/v1",
                "source": self.source,
                "symbol": self.symbol,
                "start": self.start,
                "end": self.end,
                "as_of": self.as_of,
                "edition": self.edition,
                "gaps": self.gaps,
                "versions": {k: asdict(v) for k, v in versions.items()},
                "points": [(p.revision.edition, p.reference, asdict(p.bar)) for p in self.points],
            },
            sort_keys=True,
            default=str,
            separators=(",", ":"),
        )
        return sha256(content.encode()).hexdigest()


def _ceiling(
    db: Connection, source: FileSource, cutoff: datetime, edition: int | None
) -> int | None:
    # LocalHistory stores non-decreasing ISO timestamps in +08:00. Pick a
    # committed id once, so later appends cannot enter the second query.
    if edition is not None and (type(edition) is not int or not 0 < edition < 2**53):
        raise ValueError("需要正整数日线版本号")
    latest = db.exec_driver_sql(
        """SELECT max(id) FROM daily_editions
           WHERE source=? AND id<=? AND committed<=?""",
        (source, edition or 2**53 - 1, cutoff.isoformat()),
    ).scalar_one()
    if edition is not None and latest != edition:
        raise ValueError("指定版本在该来源与截止时刻不可见")
    return latest


def _revisions(
    db: Connection, source: FileSource, cutoff: datetime, editions: set[int]
) -> dict[int, Revision]:
    found = {}
    identifiers = sorted(editions)
    formats, basis = _FORMATS[source]
    for i in range(0, len(identifiers), 400):
        batch = identifiers[i : i + 400]
        slots = ",".join("?" for _ in batch)
        rows = db.exec_driver_sql(
            f"SELECT id,committed,summary FROM daily_editions WHERE source=? AND id IN ({slots})",
            (source, *batch),
        )
        for number, stamp, payload in rows:
            try:
                summary = ImportSummary.model_validate_json(payload)
                received, checked, committed = (
                    local(datetime.fromisoformat(v))
                    for v in (summary.received, summary.checked, stamp)
                )
                if (
                    summary.source != source
                    or summary.format not in formats
                    or summary.adjustment != basis
                    or not received <= checked <= committed <= cutoff
                ):
                    raise ValueError
            except (ValueError, OverflowError, TypeError):
                raise ValueError("日线版本的来源、复权或可见时间无法核对") from None
            found[number] = Revision(
                number, summary.fileSha, summary.format, basis, received, checked, committed
            )
    if found.keys() != editions:
        raise ValueError("日线明细缺少对应的版本依据")
    return found


def history_as_of(
    store: Store,
    *,
    source: FileSource,
    symbol: str,
    start: date,
    end: date,
    as_of: datetime,
    edition: int | None = None,
) -> DailySnapshot:
    """Freeze an inclusive range in one local source. No implicit fallback.

    Set edition to pin a previously observed ceiling. Unknown days remain gaps,
    including absent, suspended, delisted or not-yet-listed observations.
    """
    cutoff = local(as_of)
    if (
        source not in _FORMATS
        or type(start) is not date
        or type(end) is not date
        or not FIRST_YEAR <= start.year <= end.year <= LAST_YEAR
        or not start <= end <= cutoff.date()
        or (end == cutoff.date() and cutoff.time() < time(15))
    ):
        raise ValueError("请指定受支持的来源和截至已收盘日的日历范围")
    symbol = dated_symbol(symbol, end)
    with store.engine.connect() as db:
        ceiling = _ceiling(db, source, cutoff, edition)
        rows = db.exec_driver_sql(
            """WITH latest AS (
                 SELECT day,max(edition) AS revision FROM daily_points
                 WHERE source=? AND symbol=? AND day BETWEEN ? AND ? AND edition<=?
                 GROUP BY day)
               SELECT p.day,p.edition,p.name,p.opening,p.high,p.low,p.closing,p.volume,
                      p.amount,p.pre_close
               FROM latest JOIN daily_points p
               ON p.source=? AND p.symbol=? AND p.day=latest.day AND p.edition=latest.revision
               ORDER BY p.day""",
            (source, symbol, start.isoformat(), end.isoformat(), ceiling or 0, source, symbol),
        ).all()
        needed = {r[1] for r in rows}
        if ceiling is not None:
            needed.add(ceiling)
        revisions = _revisions(db, source, cutoff, needed)
    expected = {
        day
        for n in range(start.toordinal(), end.toordinal() + 1)
        if session_number(day := date.fromordinal(n))
    }
    points: list[VisibleDay] = []
    previous: DailyBar | None = None
    for row in rows:
        day = date.fromisoformat(row[0])
        revision = revisions[row[1]]
        if (
            day not in expected
            or day > revision.received_at.date()
            or (day == revision.received_at.date() and revision.received_at.time() < time(15))
        ):
            raise ValueError("日线日期与交易日历或接收时间不符")
        expected.remove(day)
        bar = DailyBar(symbol, row[2], day, *row[3:])
        if bar.pre_close_fen is None:
            relation = "missing"
        elif (
            previous is None
            or session_number(previous.trade_date) != (session_number(day) or 0) - 1
        ):
            relation = "unpaired"
        elif previous.close_fen != bar.pre_close_fen:
            relation = "different"
        else:
            relation = "matches"
        points.append(VisibleDay(bar, revision, relation))
        previous = bar
    return DailySnapshot(
        source, symbol, start, end, cutoff, ceiling, tuple(points), tuple(sorted(expected))
    )


def audit_edition(store: Store, query: AsOfQuery) -> AsOfReport:
    """Compare a bounded local interval under a selected edition or earlier collection time."""
    with store.engine.connect() as db:
        record = db.exec_driver_sql(
            "SELECT source, committed FROM daily_editions WHERE id=?", (query.version,)
        ).one_or_none()
    if record is None:
        raise ValueError("本机日线版本不存在，请刷新后再试")
    try:
        start, end = date.fromisoformat(query.start), date.fromisoformat(query.end)
        ceiling = local(datetime.fromisoformat(record.committed))
        known = local(datetime.fromisoformat(query.knownAt)) if query.knownAt else ceiling
    except (ValueError, OverflowError) as exc:
        raise ValueError("日期或可见时刻无效，请核对上海时间") from exc
    if (end - start).days >= 366:
        raise ValueError("每次最多核对 366 个自然日，请缩短日期范围")
    if known > ceiling:
        raise ValueError("可见时刻不能晚于本版的保存时刻")
    frozen = history_as_of(
        store,
        source=record.source,
        symbol=query.symbol,
        start=start,
        end=end,
        as_of=known,
        edition=query.version if known == ceiling else None,
    )
    if frozen.edition is not None and frozen.edition > query.version:
        raise ValueError("历史版本顺序无法核对")
    return AsOfReport(
        source=frozen.source,
        symbol=frozen.symbol,
        start=start.isoformat(),
        end=end.isoformat(),
        asOf=frozen.as_of.isoformat(),
        version=frozen.edition,
        digest=frozen.digest,
        gaps=[day.isoformat() for day in frozen.gaps],
        scope=frozen.scope,
        days=[
            AsOfDay.model_validate(
                {
                    "day": p.bar.trade_date.isoformat(),
                    "version": p.revision.edition,
                    "closeFen": p.bar.close_fen,
                    "referenceFen": p.bar.pre_close_fen,
                    "reference": p.reference,
                    "status": p.trading_status,
                    "committed": p.revision.committed_at.isoformat(),
                    "received": p.revision.received_at.isoformat(),
                    "checked": p.revision.checked_at.isoformat(),
                    "basis": p.revision.basis,
                }
            )
            for p in frozen.points
        ],
    )
