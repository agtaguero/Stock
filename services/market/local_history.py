"""Immutable local daily revisions. Import time is never substituted for trade date."""

import json
import re
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256
from secrets import token_hex
from threading import Lock, Timer
from time import monotonic
from typing import Any

from sqlalchemy.engine import Connection

from packages.contracts.local import (
    ChangeDifference,
    DailyChoice,
    DailyPoint,
    DailyPrices,
    DailySeries,
    FileSource,
    ImportCommit,
    ImportPreview,
    ImportSummary,
    LocalEdition,
)
from services.foundation.storage import Conflict, Store
from services.market.daily_changes import display_decimal
from services.market.imports import DailyBar, DailyImportError, ParsedBatch, parse_daily
from services.market.instruments import SHANGHAI

_COLUMNS = "name,opening,high,low,closing,volume,amount,pre_close"
_TTL = 600
_PAGE = 240
_MAX_SYMBOLS = 60


def _values(bar: DailyBar) -> tuple:
    return (
        bar.name,
        bar.open_fen,
        bar.high_fen,
        bar.low_fen,
        bar.close_fen,
        bar.volume_shares,
        bar.amount_fen,
        bar.pre_close_fen,
    )


def _prices(row: tuple) -> DailyPrices:
    return DailyPrices(
        name=row[0],
        openFen=row[1],
        highFen=row[2],
        lowFen=row[3],
        closeFen=row[4],
        volumeShares=row[5],
        amountFen=row[6],
        preCloseFen=row[7],
    )


def _source(batch: ParsedBatch) -> FileSource:
    if batch.format == "csv":
        return "csv"
    return "baostock" if batch.format == "baostock-csv" else "tushare"


def _rows(batch: ParsedBatch) -> list[tuple]:
    return [(bar.symbol, bar.trade_date.isoformat(), *_values(bar)) for bar in batch.rows]


def _edition(row: Any) -> LocalEdition:
    if not row:
        raise Conflict("日线版本不存在，请刷新本机记录")
    return LocalEdition(
        id=row[0], committed=row[1], summary=ImportSummary.model_validate_json(row[2])
    )


def list_editions(store: Store, before: int | None = None) -> list[LocalEdition]:
    with store.engine.connect() as db:
        rows = db.exec_driver_sql(
            "SELECT id,committed,summary FROM daily_editions WHERE id < ? ORDER BY id DESC LIMIT 30",
            (before if before is not None else 2**53,),
        )
        return [_edition(row) for row in rows]


def _latest(db: Connection, source: FileSource) -> int:
    return int(
        db.exec_driver_sql(
            "SELECT COALESCE(MAX(id),0) FROM daily_editions WHERE source=?", (source,)
        ).scalar_one()
    )


def _prior(db: Connection, source: FileSource, limit: int, rows: list[tuple]) -> dict[tuple, tuple]:
    """At most 400 key lookups per statement, even for a 20,000-row preview."""
    result = {}
    if not limit:
        return result
    for start in range(0, len(rows), 400):
        part = rows[start : start + 400]
        values = ",".join(["(?,?)"] * len(part))
        params = tuple(k for row in part for k in row[:2])
        query = f"""WITH wanted(sym,d) AS (VALUES {values})
          SELECT symbol,day,{_COLUMNS} FROM wanted JOIN daily_points p
          ON source=? AND symbol=sym AND day=d
          WHERE edition=(SELECT max(edition) FROM daily_points
             WHERE source=p.source AND symbol=sym AND day=d AND edition<=?)"""
        for entry in db.exec_driver_sql(query, (*params, source, limit)):
            result[tuple(entry[:2])] = tuple(entry[2:])
    return result


@dataclass(slots=True)
class _Draft:
    ticket: str
    summary: ImportSummary
    baseline: int
    fingerprint: str
    changes: list[tuple]
    expires: float


class LocalHistory:
    """Keep only the latest bounded preview in memory. No files, paths, or grants."""

    def __init__(self, store: Store):
        self.store = store
        self._lock = Lock()
        self._draft: _Draft | None = None
        self._timer: Timer | None = None

    @contextmanager
    def _exclusive(self):
        if not self._lock.acquire(False):
            raise Conflict("另一份日线正在核对，请稍后再试")
        try:
            yield
        finally:
            self._lock.release()

    def _clear(self):
        if self._timer:
            self._timer.cancel()
            self._timer = None
        self._draft = None

    def discard(self, ticket: str | None = None) -> None:
        with self._lock:
            if ticket is None or (self._draft and self._draft.ticket == ticket):
                self._clear()

    def preview(self, data: bytes) -> ImportPreview:
        with self._exclusive():
            self._clear()
            batch = parse_daily(data)
            source = _source(batch)
            rows = _rows(batch)
            # Re-export of an earlier file in another ordering/format cannot
            # silently become a later correction.
            fingerprint = sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()
            with self.store.engine.connect() as db:
                base = _latest(db, source)
                existing = db.exec_driver_sql(
                    "SELECT id FROM daily_editions WHERE source=? AND fingerprint=?",
                    (source, fingerprint),
                ).scalar_one_or_none()
                # We can revise a price, but cannot yet retract a candle. Never
                # accept the rest of a batch while keeping a contradicted trade.
                if batch.suspended_keys and _prior(db, source, base, list(batch.suspended_keys)):
                    raise DailyImportError("文件中的停牌日已有同来源成交记录，请核对后再整批导入。")
                prior = _prior(db, source, base, rows)
            changes = [row for row in rows if prior.get(row[:2]) != row[2:]]
            added = len(rows) - len(prior)
            summary = ImportSummary(
                source=source,
                format=batch.format,
                adjustment=batch.adjustment,
                fileSha=batch.sha256,
                received=batch.received_at.isoformat(),
                checked=batch.available_at.isoformat(),
                first=min(r[1] for r in rows),
                last=max(r[1] for r in rows),
                symbols=len({r[0] for r in rows}),
                rows=len(rows),
                added=added,
                changed=len(changes) - added,
                unchanged=len(rows) - len(changes),
                duplicates=batch.duplicates,
                suspended=batch.skipped_suspensions,
                warnings=list(batch.warnings),
            )
            # Prioritise corrections in the preview. The full series is read
            # back after committing, never merged into the demo instrument list.
            sample = []
            for row in sorted(changes or rows, key=lambda r: r[:2] not in prior)[:6]:
                previous = prior.get(row[:2])
                sample.append(
                    DailyPoint(
                        symbol=row[0],
                        date=row[1],
                        revision=0,
                        **_prices(row[2:]).model_dump(),
                        previous=_prices(previous) if previous else None,
                    )
                )
            ticket = None
            if changes and not existing and batch.adjustment != "unspecified":
                ticket = token_hex(16)
                self._draft = _Draft(
                    ticket, summary, base, fingerprint, changes, monotonic() + _TTL
                )
                self._timer = Timer(_TTL, self.discard, args=(ticket,))
                self._timer.daemon = True
                self._timer.start()
            return ImportPreview(
                summary=summary,
                sample=sample,
                ticket=ticket,
                existing=existing,
                discrepancyCount=batch.discrepancy_count,
                discrepancies=[
                    ChangeDifference(
                        record=item.record,
                        symbol=item.bar.symbol,
                        date=item.bar.trade_date.isoformat(),
                        closeFen=item.bar.close_fen,
                        preCloseFen=item.bar.pre_close_fen,
                        amount=display_decimal(item.values.amount),
                        percent=display_decimal(item.values.percent),
                    )
                    for item in batch.change_examples
                    if item.bar.pre_close_fen is not None
                ],
            )

    def commit(self, command: ImportCommit) -> LocalEdition:
        with self._exclusive():
            draft = self._draft
            if (
                not draft
                or draft.ticket != command.ticket
                or draft.summary.fileSha != command.fileSha
                or monotonic() >= draft.expires
            ):
                raise Conflict("预览已失效，请重新选择并核对文件")
            source = draft.summary.source
            with self.store.transaction() as db:
                if _latest(db, source) != draft.baseline:
                    raise Conflict("该来源已有更新，请重新核对差异")
                committed = datetime.now(SHANGHAI)
                last = db.exec_driver_sql(
                    "SELECT committed FROM daily_editions ORDER BY id DESC LIMIT 1"
                ).scalar_one_or_none()
                if committed < datetime.fromisoformat(draft.summary.checked) or (
                    last and committed < datetime.fromisoformat(last)
                ):
                    raise Conflict("本机时间早于已核验的资料，暂不保存")
                number = db.exec_driver_sql(
                    "INSERT INTO daily_editions(source,fingerprint,committed,summary) VALUES (?,?,?,?) RETURNING id",
                    (
                        source,
                        draft.fingerprint,
                        committed.isoformat(),
                        draft.summary.model_dump_json(),
                    ),
                ).scalar_one()
                db.exec_driver_sql(
                    f"INSERT INTO daily_points(source,symbol,day,edition,{_COLUMNS}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    [(source, row[0], row[1], number, *row[2:]) for row in draft.changes],
                )
            self._clear()
            return LocalEdition(id=number, committed=committed.isoformat(), summary=draft.summary)


def series(
    store: Store,
    version: int,
    query: str = "",
    symbol: str | None = None,
    before: str | None = None,
) -> DailySeries:
    """A version is a ceiling within one source. A later import cannot alter its views."""
    with store.engine.connect() as db:
        edition = _edition(
            db.exec_driver_sql(
                "SELECT id,committed,summary FROM daily_editions WHERE id=?", (version,)
            ).first()
        )
        source = edition.summary.source
        # An exact ticker is an identity, never a partial match against a
        # similarly named security. Filter first to use the (source,symbol,...)
        # index for paging one security through a large revision history.
        code = query.upper()
        if re.fullmatch(r"[0-9]{6}(?:\.(?:SZ|SH|BJ))?", code):
            candidates = (
                (code,) if "." in code else tuple(f"{code}.{x}" for x in ("SH", "SZ", "BJ"))
            )
            restrict = "AND symbol IN (" + ",".join("?" for _ in candidates) + ")"
        else:
            candidates = ()
            restrict = ""
        found = db.exec_driver_sql(
            f"""WITH days AS (
                SELECT symbol,day,max(edition) AS last_id FROM daily_points
                WHERE source=? AND edition<=? {restrict} GROUP BY symbol,day
            ), symbols AS (
                SELECT symbol, count(*) AS n, max(last_id) AS recent, max(day) AS latest FROM days GROUP BY symbol
            )
            SELECT s.symbol,
              (SELECT name FROM daily_points WHERE source=? AND symbol=s.symbol AND day=s.latest
               AND edition<=? ORDER BY edition DESC LIMIT 1) AS label,s.n
            FROM symbols s WHERE instr(s.symbol,upper(?)) OR instr(upper(label),upper(?))
            ORDER BY s.recent DESC,s.symbol LIMIT ?""",
            (source, version, *candidates, source, version, query, query, _MAX_SYMBOLS + 1),
        ).all()
        choices = [DailyChoice(symbol=r[0], name=r[1], count=r[2]) for r in found[:_MAX_SYMBOLS]]
        if symbol and all(c.symbol != symbol for c in choices):
            raise Conflict("所选标的不在当前结果内，请重新选择")
        selected = symbol or (choices[0].symbol if choices else None)
        rows = []
        if selected:
            rows = db.exec_driver_sql(
                f"""SELECT day,edition,{_COLUMNS} FROM daily_points AS p
                    WHERE source=? AND symbol=? AND day<?
                    AND edition=(SELECT max(edition) FROM daily_points
                        WHERE source=p.source AND symbol=p.symbol AND day=p.day AND edition<=?)
                    ORDER BY day DESC LIMIT ?""",
                (source, selected, before or "9999-12-31", version, _PAGE + 1),
            ).all()
        prior = _prior(
            db, source, version - 1, [(selected, r[0]) for r in rows[:_PAGE] if r[1] == version]
        )
    points = []
    for row in reversed(rows[:_PAGE]):
        assert selected is not None
        old = prior.get((selected, row[0])) if row[1] == version else None
        points.append(
            DailyPoint(
                symbol=selected,
                date=row[0],
                revision=row[1],
                **_prices(tuple(row[2:])).model_dump(),
                previous=_prices(old) if old else None,
            )
        )
    return DailySeries(
        edition=edition,
        choices=choices,
        truncated=len(found) > _MAX_SYMBOLS,
        symbol=selected,
        points=points,
        more=len(rows) > _PAGE,
    )
