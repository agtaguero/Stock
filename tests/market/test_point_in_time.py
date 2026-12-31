"""Actual local import transactions with synthetic bars and a controlled receipt clock."""

from contextlib import closing
from datetime import UTC, date, datetime, timedelta

import pytest

from packages.contracts.local import ImportCommit
from services.foundation.storage import Store
from services.market import imports, local_history
from services.market.import_calendar import session_number
from services.market.instruments import SHANGHAI
from services.market.local_history import LocalHistory
from services.market.point_in_time import history_as_of

AT = datetime(2026, 3, 2, 16, tzinfo=SHANGHAI)
START, END = date(2026, 2, 13), date(2026, 2, 25)
HEADER = b"exchange,code,trade_date,open,high,low,close,volume_shares,pre_close,adjustment\n"
FIRST = b"SZ,000001,2026-02-13,10,11,10,10,100,,raw\n"
LAST = b"SZ,000001,2026-02-25,12,12,11,12,200,11,raw\n"
MIDDLE = b"SZ,000001,2026-02-24,10,11,10,11,150,10,raw\n"


@pytest.fixture
def history(tmp_path, monkeypatch):
    class Clock(datetime):
        at = AT

        @classmethod
        def now(cls, tz=None):
            return cls.at.astimezone(tz)

    monkeypatch.setattr(local_history, "datetime", Clock)
    monkeypatch.setattr(imports, "datetime", Clock)
    with closing(Store(tmp_path, [])) as store:
        drafts = LocalHistory(store)

        def save(data, when=AT):
            Clock.at = when
            preview = drafts.preview(data)
            assert preview.ticket
            return drafts.commit(
                ImportCommit(ticket=preview.ticket, fileSha=preview.summary.fileSha)
            )

        try:
            yield store, save
        finally:
            drafts.discard()


def _snapshot(store, **changes):
    args = dict(source="csv", symbol="000001.SZ", start=START, end=END, as_of=AT)
    return history_as_of(store, **(args | changes))


def test_late_gap_fill_and_reference_only_correction_have_their_own_visibility(history):
    store, save = history
    old = save(HEADER + LAST + FIRST)
    unseen = _snapshot(store, as_of=AT - timedelta(microseconds=1))
    assert unseen.edition is None and not unseen.points
    assert unseen.gaps == (START, date(2026, 2, 24), END)
    initial = _snapshot(store)
    assert initial.scope == "local-review" and initial.edition == old.id
    assert initial.gaps == (date(2026, 2, 24),)
    assert [row.reference for row in initial.points] == ["missing", "unpaired"]
    assert all(row.trading_status == "unknown" for row in initial.points)
    assert initial.points[0].bar.pre_close_fen is None
    assert initial.points[0].revision.file_sha == old.summary.fileSha
    assert initial.points[0].revision.received_at == AT
    digest = initial.digest
    t2 = AT + timedelta(microseconds=1)
    filled = save(HEADER + MIDDLE, t2)
    t3 = AT + timedelta(days=1)
    corrected = save(HEADER + LAST.replace(b"200,11", b"200,10.99"), t3)
    assert _snapshot(store, as_of=AT.astimezone(UTC)).digest == digest
    assert _snapshot(store, as_of=t3, edition=old.id).points == initial.points
    with pytest.raises(ValueError, match="不可见"):
        _snapshot(store, edition=filled.id)
    interim = _snapshot(store, as_of=t2)
    assert not interim.gaps
    assert [row.reference for row in interim.points] == ["missing", "matches", "matches"]
    assert interim.points[-1].revision.edition == old.id
    final = _snapshot(store, as_of=t3)
    assert [r.revision.edition for r in final.points] == [old.id, filled.id, corrected.id]
    assert [r.revision.committed_at for r in final.points] == [AT, t2, t3]
    assert final.points[-1].reference == "different"
    assert final.points[-1].bar.pre_close_fen == 1099
    assert interim.points[-1].bar.pre_close_fen == 1100
    assert len({digest, interim.digest, final.digest}) == 3


def test_same_timestamp_edition_ceiling_and_source_isolation(history):
    store, save = history
    a = save(HEADER + FIRST)
    b = save(HEADER + FIRST.replace(b"100,", b"200,"))
    ts = save(
        b"ts_code,trade_date,open,high,low,close,vol,pre_close\n"
        b"000001.SZ,20260213,10,10,9,10,3.41,10\n"
    )
    bao = save(
        b"date,code,open,high,low,close,volume,preclose,adjustflag,tradestatus\n"
        b"2026-02-13,sz.000001,10,10,9,10,234,9,3,1\n"
        b"2026-02-24,sz.000001,10,10,10,10,0,10,3,0\n"
    )
    assert _snapshot(store, edition=a.id).points[0].bar.volume_shares == 100
    assert _snapshot(store).edition == b.id
    assert _snapshot(store).points[0].bar.volume_shares == 200
    assert _snapshot(store, symbol="600667.SH").points == ()
    (row,) = _snapshot(store, source="tushare", edition=ts.id).points
    assert row.revision.basis == "daily-schema" and row.bar.volume_shares == 341
    assert row.trading_status == "unknown"
    record = _snapshot(store, source="baostock")
    assert record.edition == bao.id
    assert record.points[0].trading_status == "file-trading"
    assert record.points[0].revision.basis == "declared-raw"
    # The original schema retained only a batch-level suspension count.
    assert record.gaps == (date(2026, 2, 24), END)
    with pytest.raises(ValueError, match="不可见"):
        _snapshot(store, edition=ts.id)


def test_daily_snapshots_are_not_truncated_by_the_desktop_page_size(history):
    store, save = history
    start = date(2024, 12, 31)
    dates = [start + timedelta(days=n) for n in range((END - start).days + 1)]
    days = [d for d in dates if session_number(d)]
    save(
        HEADER
        + b"".join(FIRST.replace(b"2026-02-13", d.isoformat().encode()) for d in reversed(days))
    )
    snapshot = _snapshot(store, start=start)
    assert len(snapshot.points) > 240
    assert [p.bar.trade_date for p in snapshot.points] == days
    assert not snapshot.gaps


def test_rejects_unknown_or_future_dates_bad_clocks_and_unverified_versions(history):
    store, save = history
    save(HEADER + FIRST)
    for change in [
        {"source": "demo"},
        {"symbol": "000001.SH"},
        {"symbol": "DEMO01"},
        {"start": date(2004, 12, 31)},
        {"start": END, "end": START},
        {"end": AT.date() + timedelta(days=1)},
        {"as_of": AT.replace(tzinfo=None)},
        {"as_of": AT.replace(hour=14), "end": AT.date()},
        {"as_of": AT, "edition": True},
        {"as_of": AT, "edition": 0},
    ]:
        with pytest.raises(ValueError):
            _snapshot(store, **change)
    with store.transaction() as db:
        db.exec_driver_sql("UPDATE daily_editions SET summary='private'")
    with pytest.raises(ValueError, match="可见时间") as caught:
        _snapshot(store)
    assert "private" not in str(caught.value)


def test_desktop_as_of_honors_the_selected_receipt_or_a_strictly_earlier_time(history):
    from packages.contracts.local import AsOfQuery
    from services.market.point_in_time import audit_edition

    store, save = history
    old = save(HEADER + FIRST + LAST)
    updated = save(HEADER + MIDDLE + LAST, AT + timedelta(minutes=3))
    query = AsOfQuery(
        version=updated.id, symbol="000001.SZ", start=START.isoformat(), end=END.isoformat()
    )
    now = audit_edition(store, query)
    earlier = audit_edition(store, query.model_copy(update={"knownAt": AT.isoformat()}))
    assert now.scope == "local-review" and now.version == updated.id and not now.gaps
    assert [d.version for d in now.days] == [old.id, updated.id, old.id]
    assert earlier.version == old.id and earlier.gaps == ["2026-02-24"]
    assert (
        earlier.digest == audit_edition(store, query.model_copy(update={"version": old.id})).digest
    )
    assert now.digest != earlier.digest and earlier.days[-1].reference == "unpaired"
    assert now.days[-1].reference == "matches"
    for args in (
        {"version": 3000},
        {"knownAt": (AT + timedelta(hours=1)).isoformat()},
        {"start": "2026-02-29"},
        {"start": "2025-01-20"},
    ):
        with pytest.raises(ValueError):
            audit_edition(store, query.model_copy(update=args))
