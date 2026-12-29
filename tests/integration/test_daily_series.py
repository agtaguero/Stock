"""Audit local day bars through independent expected quantities and cursor traversal."""

from contextlib import closing, contextmanager
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from apps.server.api import build_api
from packages.contracts.local import ImportCommit
from services.foundation.storage import Store
from services.market.import_calendar import session_number
from services.market.imports import DailyImportError
from services.market.local_history import LocalHistory, list_editions, series

HEADER = b"exchange,code,name,trade_date,open,high,low,close,volume_shares,amount_yuan,pre_close,adjustment\n"
BEFORE = b"SZ,000001,A,20250930,10,10,10,10,1,10,10,raw\n"
AFTER = b"SZ,000001,A,20251010,10,10,10,10,2,20,10,raw\n"
FILL = b"SZ,000001,A,20251009,10,10,10,10,3,30,10,raw\n"


@contextmanager
def _db(path):
    with closing(Store(path, [])) as store:
        drafts = LocalHistory(store)
        try:
            yield store, drafts
        finally:
            drafts.discard()


def _save(drafts, payload):
    draft = drafts.preview(payload)
    assert draft.ticket
    return drafts.commit(ImportCommit(ticket=draft.ticket, fileSha=draft.summary.fileSha))


def test_source_bound_gap_fill_and_only_the_reference_price_changes(tmp_path):
    original = HEADER + AFTER + BEFORE
    with _db(tmp_path) as (db, drafts):
        first = _save(drafts, original)
        assert any("缺 1 个交易日" in w for w in first.summary.warnings)
        frozen = series(db, first.id)
        assert [p.date for p in frozen.points] == ["2025-09-30", "2025-10-10"]
        foreign = _save(
            drafts,
            b"ts_code,trade_date,open,high,low,close,vol,amount,pre_close\n"
            b"000001.SZ,20251010,5,6,5,6,1.25,0.75,5\n",
        )
        revised = HEADER + BEFORE + FILL + AFTER.replace(b",10,raw", b",9.99,raw")
        amendment = drafts.preview(revised)
        assert (
            amendment.summary.added == amendment.summary.changed == amendment.summary.unchanged == 1
        )
        assert amendment.sample[0].date == "2025-10-10"
        assert amendment.sample[0].previous.preCloseFen == 1000
        assert amendment.sample[0].preCloseFen == 999
        assert not any("个交易日" in w for w in amendment.summary.warnings)
        assert amendment.ticket
        current = drafts.commit(
            ImportCommit(ticket=amendment.ticket, fileSha=amendment.summary.fileSha)
        )
        assert series(db, first.id) == frozen
        reordered = drafts.preview(HEADER + BEFORE + AFTER)
        assert reordered.existing == first.id and reordered.ticket is None
        unchanged_slice = drafts.preview(HEADER + FILL)
        assert unchanged_slice.ticket is unchanged_slice.existing is None
        assert unchanged_slice.summary.unchanged == 1

    with _db(tmp_path) as (db, _):
        assert series(db, first.id) == frozen
        assert [e.id for e in list_editions(db)] == [current.id, foreign.id, first.id]
        points = series(db, current.id).points
        assert [(p.date, p.revision) for p in points] == [
            ("2025-09-30", first.id),
            ("2025-10-09", current.id),
            ("2025-10-10", current.id),
        ]
        latest = points[-1]
        assert latest.closeFen == latest.previous.closeFen == 1000
        assert latest.preCloseFen == 999 and latest.previous.preCloseFen == 1000
        (other,) = series(db, foreign.id).points
        assert (other.closeFen, other.preCloseFen, other.volumeShares, other.amountFen) == (
            600,
            500,
            125,
            75000,
        )
        assert other.previous is None


def test_last_cent_and_last_share_survive_the_desktop_http_round_trip(tmp_path):
    # Stress integers at JavaScript's boundary, not actual tradable prices.
    token = "synthetic-local-only-" * 2
    headers = {"Authorization": f"Bearer {token}"}
    with TestClient(build_api(tmp_path, token, desktop=True), headers=headers) as client:
        client.headers.update({"X-Stock-Database": client.get("/v1/health").json()["database"]})

        def preview(payload):
            return client.post(
                "/v1/local/preview",
                content=payload,
                headers={"Content-Type": "application/octet-stream"},
            )

        bound = 2**53 - 1
        money = "90071992547409.91"
        payload = (
            HEADER
            + (
                f"SZ,000001,A,20250930,{money},{money},{money},{money},1,{money},{money},raw\n"
                f"SZ,000001,A,20251009,0.01,0.01,0.01,0.01,{bound},{money},,raw\n"
                "SZ,000001,A,20251010,0.01,0.01,0.01,0.01,1,,0.01,raw\n"
            ).encode()
        )
        draft = preview(payload).json()
        saved = client.post(
            "/v1/local/commit",
            json={"ticket": draft["ticket"], "fileSha": draft["summary"]["fileSha"]},
        )
        assert saved.status_code == 200
        for bad in (
            payload.replace(b".91", b".92"),
            payload.replace(str(bound).encode(), str(bound + 1).encode()),
        ):
            assert preview(bad).status_code == 422
        assert len(client.get("/v1/local/editions").json()) == 1
        response = client.get("/v1/local/series", params={"version": saved.json()["id"]}).json()
        price, volume, missing = response["points"]
        for field in ("openFen", "lowFen", "highFen", "closeFen", "preCloseFen", "amountFen"):
            assert price[field] == bound and type(price[field]) is int
        assert volume["volumeShares"] == volume["amountFen"] == bound
        assert type(volume["volumeShares"]) is int and volume["preCloseFen"] is None
        assert missing["amountFen"] is None and missing["preCloseFen"] == 1


def test_exact_page_boundaries_truncated_choices_and_predecessors(tmp_path):
    start = date(2024, 1, 1)
    days = [d.isoformat() for n in range(731) if session_number(d := start + timedelta(days=n))][
        :481
    ]
    assert len(days) == 481
    days_changed = {0, 1, 240, 241, 480}

    def generate(revised):
        return b"".join(
            f"SZ,300999,样股A,{d},10,10,10,10,{i + 1},{10 * (i + 1)},{'9.99' if revised else '10'},raw\n".encode()
            for i, d in enumerate(days)
            if not revised or i in days_changed
        )

    with _db(tmp_path) as (db, drafts):
        others = b"".join(BEFORE.replace(b"000001", f"30{i:04}".encode()) for i in range(61))
        original = _save(drafts, HEADER + others + generate(False))
        default = series(db, original.id)
        assert default.truncated and len(default.choices) == 60
        assert all(item.symbol != "300999.SZ" for item in default.choices)
        revised = _save(drafts, HEADER + generate(True))
        assert revised.summary.changed == 5
        for edition in [original, revised]:
            stop = len(days)
            before = None
            for length in (240, 240, 1):
                page = series(db, edition.id, query="样股a", symbol="300999.SZ", before=before)
                assert len(page.choices) == 1 and page.choices[0].count == len(days)
                assert len(page.points) == length and page.more == (stop > length)
                assert [p.date for p in page.points] == days[stop - length : stop]
                for i, p in enumerate(page.points, stop - length):
                    assert p.volumeShares == i + 1 and p.amountFen == 1000 * (i + 1)
                    if edition == revised and i in days_changed:
                        assert p.preCloseFen == 999 and p.previous.preCloseFen == 1000
                        assert p.revision == revised.id
                    else:
                        assert p.preCloseFen == 1000 and p.revision == original.id
                before = page.points[0].date
                stop -= length
            assert stop == 0
            older = series(db, edition.id, query="300999.sz", before=before)
            assert not older.points and not older.more


def test_editions_pagination_is_exclusive_across_many_pre_close_updates(tmp_path):
    with _db(tmp_path) as (db, drafts):
        for i in range(35):
            prior = f",10.{i:02},raw".encode()
            _save(drafts, HEADER + AFTER.replace(b",10,raw", prior))
        page = list_editions(db)
        assert len(page) == 30
        remaining = list_editions(db, page[-1].id)
        assert len(remaining) == 5 and list_editions(db, remaining[-1].id) == []
        for e in page + remaining:
            (point,) = series(db, e.id).points
            assert point.preCloseFen == 999 + e.id
            if e.id > 1:
                assert point.previous.preCloseFen == 998 + e.id


def test_maximum_batch_reordered_replay_and_overflow_do_not_write(tmp_path):
    # 5,000 distinct synthetic codes put the SQLite key probes across 50 chunks.
    rows = [
        f"SZ,30{i:04},A,{day},10,10,10,10,{i + 1},{10 * (i + 1)},10,raw\n".encode()
        for i in range(5000)
        for day in ("20250930", "20251009", "20251010", "20251013")
    ]
    with _db(tmp_path) as (db, drafts):
        first = _save(drafts, HEADER + b"".join(rows))
        assert first.summary.added == 20_000 and first.summary.symbols == 5000
        duplicate = drafts.preview(HEADER + b"".join(reversed(rows)))
        assert duplicate.ticket is None and duplicate.existing == first.id
        assert duplicate.summary.unchanged == 20_000 and duplicate.summary.changed == 0
        with pytest.raises(DailyImportError):
            drafts.preview(HEADER + b"".join(rows) + rows[0])
        assert list_editions(db) == [first]
    with _db(tmp_path) as (db, _):
        for i in (0, 99, 100, 4999):
            result = series(db, first.id, query=f"30{i:04d}.SZ")
            assert len(result.points) == 4 and result.choices[0].count == 4
            assert all(p.volumeShares == i + 1 and p.previous is None for p in result.points)


def test_explicit_suspension_conflict_never_publishes_the_other_new_rows(tmp_path):
    head = b"date,code,open,high,low,close,volume,amount,adjustflag,tradestatus\n"
    traded = b"2025-10-09,sz.000001,10,10,10,10,100,1000,3,1\n"
    halted = b"2025-10-09,sz.000001,10,10,10,10,0,0,3,0\n"
    fresh = b"2025-10-13,sz.000001,10,11,10,11,100,1100,3,1\n"
    with _db(tmp_path) as (db, drafts):
        csv_only = _save(drafts, HEADER + AFTER)
        first = _save(drafts, head + traded)
        with pytest.raises(DailyImportError, match="停牌"):
            drafts.preview(head + fresh + halted)
        assert list_editions(db) == [first, csv_only]
        assert [p.date for p in series(db, first.id).points] == ["2025-10-09"]
        # A different file source has a trade on Oct 10. Keep those records
        # independent and allow a nonconflicting suspension in this source.
        latest = _save(drafts, head + fresh + halted.replace(b"10-09", b"10-10"))
        assert latest.summary.suspended == latest.summary.added == 1
        assert [p.date for p in series(db, latest.id).points] == ["2025-10-09", "2025-10-13"]
        assert [p.date for p in series(db, csv_only.id).points] == ["2025-10-10"]


def test_tushare_csv_reencoded_as_json_cannot_overwrite_a_later_correction(tmp_path):
    csv = (
        b"ts_code,trade_date,open,high,low,close,vol,amount,pre_close\n"
        b"600000.SH,20251013,10,10.01,9.99,10,1.01,1.01001,9.99\n"
    )
    reordered = (
        b'{"code":0,"data":{"fields":["trade_date","ts_code","low","high","close","open",'
        b'"vol","amount","pre_close"],"items":[["20251013","600000.SH",9.99,10.01,10,10,'
        b"1.01,1.01001,9.99]]}}"
    )
    with _db(tmp_path) as (db, drafts):
        first = _save(drafts, csv)
        corrected = _save(drafts, reordered.replace(b"1.01001,9.99", b"1.01001,10"))
        repeated = drafts.preview(reordered)
        assert repeated.summary.fileSha != first.summary.fileSha
        assert repeated.existing == first.id and repeated.ticket is None
        assert list_editions(db) == [corrected, first]
        (point,) = series(db, corrected.id).points
        assert (point.volumeShares, point.amountFen) == (101, 101001)
        assert point.preCloseFen == 1000 and point.previous.preCloseFen == 999


def test_exact_codes_never_follow_another_symbols_name(tmp_path):
    with _db(tmp_path) as (db, drafts):
        misleading = AFTER.replace(b",A,", b",A600000.SH,")
        first = _save(drafts, HEADER + misleading)
        assert not series(db, first.id, "600000").choices
        assert not series(db, first.id, "600000.sh").choices
        assert series(db, first.id, "A600").symbol == "000001.SZ"
        other = AFTER.replace(b"SZ,000001", b"SH,600000")
        second = _save(drafts, HEADER + other)
        assert [c.symbol for c in series(db, second.id, "600000").choices] == ["600000.SH"]
        assert series(db, second.id, "600000.sh").symbol == "600000.SH"
        assert not series(db, second.id, "600000.sz").choices


def test_shipped_fictional_files_keep_the_guide_reproducible(tmp_path):
    from pathlib import Path

    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p14/examples"
    payloads = [p.read_bytes() for p in sorted(folder.glob("0*-fictional-*.csv"))]
    assert len(payloads) == 5
    with _db(tmp_path) as (db, drafts):
        for number, contents in enumerate(payloads, 1):
            assert _save(drafts, contents).id == number
        original, lots, shares, revised = (
            series(db, v, symbol="000001.SZ").points for v in range(1, 5)
        )
        assert [len(items) for items in (original, lots, shares, revised)] == [4, 3, 4, 4]
        assert [d.date for d in lots] == ["2025-12-25", "2025-12-29", "2025-12-30"]
        for point in (*original, *lots, *shares, *revised):
            assert (point.volumeShares, point.amountFen) == (360, 420000)
        assert original[2].preCloseFen is None
        assert lots[1].preCloseFen == shares[2].preCloseFen == 1100
        assert lots[-1].closeFen == shares[-1].closeFen == 1201
        assert revised[-1].closeFen == 1202
        assert original[-1].closeFen == revised[-1].previous.closeFen == 1200
        assert drafts.preview(payloads[0]).ticket is None
        # Correction marks belong only to the edition that wrote the changed point.
        carried = series(db, 5, symbol="000001.SZ").points
        assert carried[:-1] == revised[:-1]
        assert carried[-1] == revised[-1].model_copy(update={"previous": None})
        chart = series(db, 5, symbol="600000.SH").points
        assert len(chart) == 160
        assert (chart[-1].date, chart[-1].closeFen) == ("2025-09-26", 1457)


def test_reported_change_is_a_source_check_not_a_new_price_version(tmp_path):
    source = (
        b"ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount\n"
        b"300001.SZ,20251229,12,12,12,12,12,0,0,1,1.20\n"
        b"300001.SZ,20251230,12,12.2,12,12.10,11.90,PRIVATE_VALUE,0.83,1,1.21\n"
    )
    with _db(tmp_path) as (db, drafts):
        draft = drafts.preview(source)
        assert draft.discrepancyCount == 1
        (change,) = draft.discrepancies
        assert change.model_dump() == {
            "record": 2,
            "symbol": "300001.SZ",
            "date": "2025-12-30",
            "closeFen": 1210,
            "preCloseFen": 1190,
            "amount": None,
            "percent": "0.83",
        }
        assert "PRIVATE_VALUE" not in draft.model_dump_json()
        edition = _save(drafts, source)
        warnings = edition.summary.warnings
        assert any("涨跌幅" in w for w in warnings)
        assert any("格式无法核对" in w for w in warnings)
        assert "PRIVATE_VALUE" not in edition.model_dump_json()
        assert "discrepancies" not in edition.model_dump() and all(
            "0.83" not in w for w in warnings
        )
        frozen = series(db, edition.id)
        assert frozen.points[-1].preCloseFen == 1190 and frozen.points[-1].closeFen == 1210
        fixed = drafts.preview(source.replace(b"PRIVATE_VALUE,0.83", b"0.20,1.68"))
        assert fixed.ticket is None and fixed.existing == edition.id
        assert fixed.discrepancyCount == 0 and fixed.discrepancies == []
        assert fixed.summary.unchanged == 2
        assert not any("数据第" in w for w in fixed.summary.warnings)
        assert list_editions(db) == [edition] and series(db, edition.id) == frozen


def test_preview_caps_numeric_evidence_independently_from_unique_sorted_bars(tmp_path):
    header = b"ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol\n"
    good = b"300001.SZ,20251230,12,12.2,12,12.10,11.90,0.20,1.68,1\n"
    gap = good.replace(b"0.20,1.68", b"+000.2000001000,1.685")
    missing = good.replace(b"11.90", b"")
    no_values = good.replace(b"0.20,1.68", b"NA,UNKNOWN")
    old = b"300001.SZ,20251229,12,12,12,12,12,0,-1,1\n"
    with _db(tmp_path) as (db, drafts):
        preview = drafts.preview(
            header + good + no_values + missing.replace(b"300001", b"300002") + old + gap * 8
        )
        assert preview.discrepancyCount == 9
        assert [e.record for e in preview.discrepancies] == list(range(4, 10))
        first, *others = preview.discrepancies
        assert first.amount is None and first.percent == "-1.00"
        assert all(e.amount == "0.2000001" and e.percent == "1.685" for e in others)
        assert preview.summary.duplicates == 9 and len(preview.sample) == 3
        assert list_editions(db) == []


def test_preview_negative_baostock_percentage_has_no_vendor_dash_or_raw_text(tmp_path):
    data = (
        "date,code,open,high,low,close,preclose,volume,amount,adjustflag,tradestatus,pctChg\n"
        "2025-12-29,sz.300001,12,12.1,11.9,11.9,12,100,1190,3,1,—000.710000\n"
    ).encode()
    with _db(tmp_path) as (_, drafts):
        preview = drafts.preview(data)
        (value,) = preview.discrepancies
        assert value.amount is None and value.percent == "-0.71"
        assert "—000" not in preview.model_dump_json()
