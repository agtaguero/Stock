"""A personal file never joins the demo tape, reports, remote service or model inputs."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from threading import Event

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from apps.server.api import build_api
from packages.contracts.local import ImportCommit
from services.foundation.backup import DATABASE, backup, restore
from services.foundation.storage import Conflict, Store
from services.market.local_history import LocalHistory, list_editions, series
from services.research import model_probe
from services.research.model_probe import ProbeResult, Receipt
from tests.legacy_db import legacy_layout

TOKEN = "desktop-fixture-" * 3
AUTH = {"Authorization": "Bearer " + TOKEN}
HEAD = (
    b"exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment\n"
)
A = b"SZ,000001,20251229,11,13,10,12,11,360,4200,raw\n"
B = b"SH,600000,20251230,12,14,11,13,12,172,2150,raw\n"
UPDATE = A.replace(b"10,12,", b"10,13,")
TS = (
    b"ts_code,trade_date,open,high,low,close,vol,amount\n000001.SZ,20251229,10,11,9,9.5,3.60,3.60\n"
)
PROBE = {"protocol": "llamacpp", "model": "stock-local", "port": 18090, "enabled": True}


@contextmanager
def local(path):
    with TestClient(build_api(path, TOKEN, desktop=True), headers=AUTH) as http:
        http.headers.update({"X-Stock-Database": http.get("/v1/health").json()["database"]})
        yield http


def _state(client: TestClient):
    assert isinstance(client.app, FastAPI)
    return client.app.state


def preview(http, data):
    return http.post(
        "/v1/local/preview", content=data, headers={"Content-Type": "application/octet-stream"}
    )


def commit(http, draft):
    body = {"ticket": draft["ticket"], "fileSha": draft["summary"]["fileSha"]}
    return http.post("/v1/local/commit", json=body)


def test_local_only_no_defaults_or_arbitrary_bodies(tmp_path):
    with TestClient(build_api(tmp_path, TOKEN), headers=AUTH) as standalone:
        standalone.headers.update(
            {"X-Stock-Database": standalone.get("/v1/health").json()["database"]}
        )
        assert preview(standalone, HEAD + A).status_code == 403
        assert standalone.get("/v1/local/editions").status_code == 403
        assert standalone.post("/v1/local/probe", json=PROBE).status_code == 403
    with local(tmp_path) as http:
        assert preview(http, b"EXAMPLE_PRIVATE_TEXT").status_code == 422
        assert "EXAMPLE_PRIVATE_TEXT" not in preview(http, b"EXAMPLE_PRIVATE_TEXT").text
        assert preview(http, b"a" * (4 * 1024 * 1024 + 1)).status_code == 413
        assert http.post("/v1/local/preview", json={"path": "not-accepted"}).status_code == 415
        assert (
            http.post("/v1/local/probe", json={**PROBE, "prompt": "do not send"}).status_code == 422
        )
        for bad in [False, "true", 1, None]:
            assert http.post("/v1/local/probe", json={**PROBE, "enabled": bad}).status_code == 422
        assert (
            http.get(
                "/v1/local/editions", headers={"Origin": "https://example.invalid"}
            ).status_code
            == 401
        )
        del http.headers["X-Stock-Database"]
        assert http.get("/v1/local/editions").status_code == 403


def test_editions_are_immutable_and_isolated_across_files_and_restart(tmp_path):
    with local(tmp_path) as http:
        before = http.get("/v1/snapshot?at=10:33:01").json()
        draft = preview(http, HEAD + B + A + A).json()
        stats = draft["summary"]
        assert stats["symbols"] == 2 and stats["duplicates"] == 1 and stats["added"] == 2
        assert stats["first"] == "2025-12-29" and stats["last"] == "2025-12-30"
        assert http.get("/v1/local/editions").json() == []
        stale = {**draft, "summary": {**stats, "fileSha": "a" * 64}}
        assert commit(http, stale).status_code == 409
        first = commit(http, draft).json()
        assert first["id"] == 1 and first["committed"] >= stats["checked"] >= stats["received"]
        assert commit(http, draft).status_code == 409
        again = preview(http, HEAD + A + B).json()
        assert again["ticket"] is None and again["existing"] == 1
        newer = preview(http, HEAD + B + UPDATE).json()
        assert newer["summary"]["changed"] == newer["summary"]["unchanged"] == 1
        assert newer["sample"][0]["previous"]["closeFen"] == 1200
        assert commit(http, newer).json()["id"] == 2
        assert preview(http, HEAD + A + B).json()["existing"] == 1
        assert commit(http, preview(http, TS).json()).json()["id"] == 3
        assert http.get("/v1/snapshot?at=10:33:01").json() == before
        assert http.get("/v1/preferences/personal").json()["groups"][0]["symbols"] == []
        assert http.get("/v1/detail/000001.SZ?at=10:33:01").status_code == 422
    with local(tmp_path) as http:
        assert [e["id"] for e in http.get("/v1/local/editions").json()] == [3, 2, 1]
        assert len(http.get("/v1/local/editions?before=2").json()) == 1

        def read(version, **args):
            reply = http.get("/v1/local/series", params={"version": version, **args})
            assert reply.status_code == 200, reply.text
            return reply.json()

        for version, price in [(1, 1200), (2, 1300), (3, 950)]:
            row = read(version, query="000001")["points"][0]
            assert row["closeFen"] == price and row["revision"] == version
            assert row["volumeShares"] == 360
            assert (row["previous"] is not None) == (version == 2)
        assert read(2, query="600000.sh")["points"][0]["revision"] == 1
        assert read(2, before="2025-12-29")["points"] == []
        assert read(3, query="600000")["choices"] == []
        assert http.get("/v1/local/series?version=2&symbol=DEMO01").status_code == 422
        assert http.get("/v1/local/series?version=8").status_code == 409
        assert (
            http.get("/v1/local/series?version=2&query=600000&symbol=000001.SZ").status_code == 409
        )


def test_preview_lifetime_and_unconfirmed_adjustment(tmp_path, monkeypatch):
    with local(tmp_path) as http:
        data = (HEAD + A).replace(b",adjustment", b"").replace(b",raw", b"")
        assert preview(http, data).json()["ticket"] is None
        draft = preview(http, HEAD + A).json()
        other = preview(http, HEAD + B).json()
        assert commit(http, draft).status_code == 409
        assert http.post("/v1/local/discard?ticket=" + draft["ticket"]).status_code == 200
        assert http.post("/v1/local/discard?ticket=" + other["ticket"]).status_code == 200
        assert commit(http, other).status_code == 409
        draft = preview(http, HEAD + A).json()
        monkeypatch.setattr("services.market.local_history.monotonic", lambda: float("inf"))
        assert commit(http, draft).status_code == 409
        assert http.get("/v1/local/editions").json() == []


def save(local_db, data):
    preview = local_db.preview(data)
    assert preview.ticket
    return local_db.commit(ImportCommit(ticket=preview.ticket, fileSha=preview.summary.fileSha))


def test_atomic_write_rollback_stale_readers_and_restoration(tmp_path):
    path = tmp_path / "current"
    with closing(Store(path, [])) as store:
        first, second = LocalHistory(store), LocalHistory(store)
        try:
            old = first.preview(HEAD + A)
            with store.transaction() as db:
                db.exec_driver_sql("""CREATE TRIGGER interrupt BEFORE INSERT ON daily_points
                                WHEN NEW.symbol='600000.SH' BEGIN SELECT RAISE(ABORT,'test'); END""")
            with pytest.raises(IntegrityError):
                save(second, HEAD + A + B)
            assert not list_editions(store)
            with store.transaction() as db:
                db.exec_driver_sql("DROP TRIGGER interrupt")
            save(second, HEAD + A + B)
            assert old.ticket is not None
            with pytest.raises(Conflict, match="更新"):
                first.commit(ImportCommit(ticket=old.ticket, fileSha=old.summary.fileSha))
            backup(path, tmp_path / "snap")
            save(second, HEAD + UPDATE)
            assert series(store, 2).points[0].closeFen == 1300
        finally:
            first.discard()
            second.discard()
    restore(tmp_path / "snap", tmp_path / "restored")
    with closing(Store(tmp_path / "restored", [])) as store:
        assert len(list_editions(store)) == 1 and series(store, 1).points[0].closeFen == 1200


def test_upgrade_v3_leaves_a_usable_copy_and_no_added_imports(tmp_path):
    with closing(Store(tmp_path, ["DEMO01"])) as db:
        identity = db.identity
    with closing(sqlite3.connect(tmp_path / DATABASE)) as con:
        legacy_layout(con, 3)
    with closing(Store(tmp_path, ["DEMO01"])) as db:
        assert db.identity == identity and not list_editions(db)
    copies = list((tmp_path / "backups").iterdir())
    assert len(copies) == 1
    assert json.loads((copies[0] / "guanchao-backup.json").read_text())["schema"] == 3
    with closing(sqlite3.connect(copies[0] / DATABASE)) as db:
        assert db.execute("PRAGMA user_version").fetchone() == (3,)


def test_manual_probe_one_at_a_time_and_no_file_data(tmp_path, monkeypatch):
    started, finish = Event(), Event()
    calls = []

    def synthetic(protocol, model, **args):
        calls.append((protocol, model, args))
        started.set()
        assert finish.wait(5)
        return ProbeResult(
            protocol,
            model,
            123,
            (
                Receipt(1, 123400, "分", 51, 18, 60),
                Receipt(2, 105600, "分", 51, 18, 63),
            ),
        )

    monkeypatch.setattr(model_probe, "probe_local", synthetic)
    with local(tmp_path) as http, ThreadPoolExecutor(1) as pool:
        assert commit(http, preview(http, HEAD + A).json()).status_code == 200
        before = http.get("/v1/research").json()
        assert not calls
        future = pool.submit(http.post, "/v1/local/probe", json=PROBE)
        try:
            assert started.wait(3)
            assert http.post("/v1/local/probe", json=PROBE).status_code == 409
            assert http.get("/v1/snapshot?at=10:33:01").status_code == 200
        finally:
            finish.set()
        assert future.result().json()["receipts"][1]["value_fen"] == 105600
        assert calls == [
            ("llamacpp", "stock-local", {"enabled": True, "port": 18090, "mode": "extract"})
        ]
        after = http.get("/v1/research").json()
        assert before["plan"] == after["plan"] and not after["requests"] and not after["expenseFen"]


def test_whole_file_comparison_is_read_only_and_cannot_use_a_remote_service(tmp_path):
    path = "/v1/local/compare-files"
    data = HEAD + A
    docs = len(data).to_bytes(4, "big") + data + HEAD + UPDATE + B

    def send(h, body=docs, /, **headers):
        return h.post(
            path, content=body, headers={"Content-Type": "application/octet-stream", **headers}
        )

    with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
        remote.headers["X-Stock-Database"] = remote.get("/v1/health").json()["database"]
        assert send(remote).status_code == 403
    with local(tmp_path / "personal") as h:
        assert send(h, **{"X-Stock-Database": "unexpected"}).status_code == 409
        assert send(h, **{"Content-Type": "application/json"}).status_code == 415
        assert send(h, **{"Content-Length": str(8 * 1024**2 + 5)}).status_code == 413
        assert send(h, **{"Transfer-Encoding": "chunked"}).status_code == 413
        assert send(h, b"x").status_code == 422
        with _state(h).comparison_lock:
            assert send(h).status_code == 409
        draft = preview(h, data).json()
        error = send(h, len(data).to_bytes(4, "big") + data + b"PRIVATE_PERSONAL_DATA")
        assert error.status_code == 422 and "PRIVATE" not in error.text
        response = send(h)
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        result = response.json()
        assert result["union"] == 2 and result["pairedTrades"] == 1

        def search(**params):
            return h.post(
                path,
                content=docs,
                params=params,
                headers={"Content-Type": "application/octet-stream"},
            )

        for bad in (
            dict(query="000001L"),
            dict(query="000001.sz"),
            dict(kind="equal"),
            dict(page=0),
            dict(page=1001),
            dict(page=2),
        ):
            assert search(**bad).status_code == 422
        scoped = search(query="000001.SZ", kind="onlyA", page=1).json()
        assert scoped["query"] == "000001.SZ" and scoped["fields"] == result["fields"]
        assert sum(g["matched"] for g in scoped["groups"]) == 1
        assert h.get("/v1/local/editions").json() == []
        assert commit(h, draft).status_code == 200
        assert len(h.get("/v1/local/editions").json()) == 1
        assert send(h).json() == result
        assert len(h.get("/v1/local/editions").json()) == 1


def test_income_is_desktop_only_and_does_not_create_versions_jobs_or_model_probes(
    tmp_path, monkeypatch
):
    path = "/v1/local/income"
    data = b"ts_code,ann_date,f_ann_date,end_date,report_type,basic_eps\n000001.SZ,20250429,20250429,20241231,1,-0.1234\n"

    def forbidden(*args, **kwargs):
        raise AssertionError("file read must not invoke a local model")

    monkeypatch.setattr(model_probe, "probe_local", forbidden)

    def post(h, raw=data, /, **headers):
        return h.post(
            path, content=raw, headers={"Content-Type": "application/octet-stream", **headers}
        )

    with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
        remote.headers["X-Stock-Database"] = remote.get("/v1/health").json()["database"]
        assert post(remote).status_code == 403
    with local(tmp_path / "personal") as h:
        assert post(h, **{"Content-Length": str(4 * 1024**2 + 1)}).status_code == 413
        assert post(h, **{"Content-Type": "application/json"}).status_code == 415
        with _state(h).comparison_lock:
            assert post(h).status_code == 409
        bad = post(h, data + b"PRIVATE")
        assert bad.status_code == 422 and "PRIVATE" not in bad.text
        response = post(h)
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        assert response.json()["entries"][0]["basic"] == "-0.1234"
        assert h.get("/v1/local/editions").json() == []
        state = h.get("/v1/research").json()
        assert not state["requests"] and not state["expenseFen"]


def test_review_index_only_serves_its_temporary_main_window_handle(tmp_path, monkeypatch):
    from services.market import file_review

    upload = "/v1/local/compare-files?indexed=true"
    page = "/v1/local/review/page"
    discard = "/v1/local/review/discard"
    a = HEAD + A * 2
    b = HEAD + UPDATE + B
    body = len(a).to_bytes(4, "big") + a + b
    mime = {"Content-Type": "application/octet-stream"}
    with local(tmp_path / "source") as h:
        result = h.post(upload, content=body, headers=mime).json()
        token = result["ticket"]
        query = dict(ticket=token, query="", page=1, kind="different")
        assert h.post(page, json=query).json() == result["result"]
        assert h.post(page, json=query | {"ticket": "0" * 32}).json() is None
        assert h.post(page, json=query | {"query": "000001.SZ"}).json()["groups"][0]["matched"] == 1
        assert h.post(page, json=query | {"query": "600000"}).json()["groups"][0]["matched"] == 0
        for patch in (
            {"page": 2},
            {"file": "PRIVATE"},
            {"query": "6000%"},
            {"page": True},
            {"kind": "equal"},
        ):
            assert h.post(page, json=query | patch).status_code == 422
        assert h.post(page, json=query, headers={"X-Stock-Database": "0" * 32}).status_code == 409
        assert not h.get("/v1/local/editions").json()
        assert not h.get("/v1/research").json()["requests"]
        # Reading a page never reparses or changes the snapshot.
        with monkeypatch.context() as ctx:
            ctx.setattr(file_review, "prepare_envelope", lambda *_: pytest.fail("unexpected parse"))
            assert h.post(page, json=query).json() == result["result"]
        replacement = h.post(upload, content=body, headers=mime).json()
        assert replacement["ticket"] != token
        assert h.post(page, json=query).json() is None
        h.post(discard, json={"ticket": token}).raise_for_status()
        query["ticket"] = replacement["ticket"]
        assert h.post(page, json=query).json() == result["result"]
        with monkeypatch.context() as ctx:
            ctx.setattr(file_review, "monotonic", lambda: float("inf"))
            assert h.post(page, json=query).json() is None
        h.post(discard, json={"ticket": query["ticket"]}).raise_for_status()
        assert h.post(page, json=query).json() is None
        query["ticket"] = h.post(upload, content=body, headers=mime).json()["ticket"]
    assert _state(h).reviews._current is None
    with local(tmp_path / "source") as other:
        assert other.post(page, json=query).json() is None
        with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
            for url in (page, discard):
                assert remote.post(url, json=query).status_code == 403


def test_intraday_quality_report_is_anonymous_and_has_no_write_path(tmp_path):
    from services.market.quote_evidence import COLUMNS

    endpoint = "/v1/local/quote-evidence"
    mime = {"Content-Type": "application/octet-stream"}
    data = (
        COLUMNS
        + "\n"
        + "SRC95,600667.SH,2025-12-30,,2025-12-30T09:35:00+08:00,2025-12-30T09:35:01+08:00,2025-12-30T09:35:02+08:00,4501,4400,trading,raw\n"
    ).encode()
    with local(tmp_path) as h:
        assert h.post(endpoint, content=data).status_code == 415
        assert (
            h.post(
                endpoint, content=data, headers=mime | {"Content-Length": str(4 * 1024**2 + 1)}
            ).status_code
            == 413
        )
        with _state(h).comparison_lock:
            assert h.post(endpoint, content=data, headers=mime).status_code == 409
        result = h.post(endpoint, content=data, headers=mime)
        assert result.status_code == 200
        assert result.json()["issues"] == [["missing_event_at", 1]]
        assert result.json()["examples"] == [[2, ["missing_event_at"]]]
        assert result.json()["complete_rows"] == 0
        assert not any(
            value in result.text for value in ("600667", "SRC95", "4501,", "4400,", "2025-12-30")
        )
        failed = h.post(endpoint, content=data.replace(b"source_id", b"PRIVATE"), headers=mime)
        assert failed.status_code == 422 and "PRIVATE" not in failed.text
        assert h.get("/v1/local/editions").json() == []
        assert h.get("/v1/research").json()["requests"] == 0
        assert h.get("/v1/local/pilot").json()["revision"] == 0


def test_quote_pair_desktop_uses_only_the_local_submission_and_never_an_implicit_sample(tmp_path):
    from services.market.p2_audit_demo import synthetic

    origin = "/v1/local/quote-pairs"
    sample = origin + "/sample"
    mime = {"Content-Type": "application/octet-stream"}
    a, b, _, until = synthetic()
    cutoff = until.isoformat()
    content = len(a).to_bytes(4, "big") + a + b
    with local(tmp_path / "desktop") as h:
        demo = h.get(sample).json()
        assert demo["mode"] == "synthetic" and demo["cutoff"] == cutoff
        assert (demo["aligned"], demo["price_matches"], demo["price_conflicts"]) == (8, 2, 1)
        assert demo["incomparable"] == 5
        assert demo["left"]["rows"] == 16 and demo["right"]["rows"] == 9
        assert not demo["independent_sources_verified"] and not demo["permission_granted"]
        assert demo["observation_days"] == 0
        with _state(h).comparison_lock:
            assert h.post(origin, content=content, headers=mime).status_code == 409
        result = h.post(origin, params={"cutoff": cutoff}, content=content, headers=mime)
        assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
        assert result.json() == demo | {"mode": "local"}
        for value in ("SRC01", "SRC02", "600001", "10:00:01", "5000", "1000"):
            assert value not in result.text
        first = h.post(
            origin,
            params={"cutoff": "2026-02-26T10:00:01+08:00"},
            content=content,
            headers=mime,
        ).json()
        assert first["aligned"] == first["price_matches"] == 1
        assert first["only_left"] == first["only_right"] == 0
        latest = h.post(origin, content=content, headers=mime).json()
        assert latest["mode"] == "local" and latest["cutoff"] > cutoff
        assert latest["aligned"] == 7
        assert h.get("/v1/local/editions").json() == []
        assert h.get("/v1/research").json()["requests"] == 0
        assert h.get("/v1/local/pilot").json()["revision"] == 0
        assert h.post(origin, content=content).status_code == 415
        too_large = mime | {"Content-Length": str(8 * 1024**2 + 5)}
        assert h.post(origin, content=content, headers=too_large).status_code == 413
        for damaged in (
            b"",
            b"x",
            bytes(4) + a,
            len(a).to_bytes(4, "big") + a,
            (4 * 1024**2 + 1).to_bytes(4, "big") + b,
            content.replace(b"SRC02", b"HIDE!"),
        ):
            response = h.post(origin, content=damaged, headers=mime)
            assert response.status_code == 422 and "HIDE!" not in response.text
            assert "synthetic" not in response.text
        for query in (
            "?cutoff=HIDE",
            "?cutoff=",
            "?cutoff=x&cutoff=y",
            "?name=HIDE",
            "?cutoff=2999-01-01T12:00:00Z",
        ):
            bad = h.post(origin + query, content=content, headers=mime)
            assert bad.status_code == 422 and "HIDE" not in bad.text
        del h.headers["X-Stock-Database"]
        assert h.post(origin, content=content, headers=mime).status_code == 403
        assert h.get(sample).status_code == 403
    with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
        assert remote.post(origin, content=content, headers=mime).status_code == 403
        assert remote.get(sample).status_code == 403


def test_freshness_desktop_only_declared_clocks_and_complete_denominators(tmp_path):
    from services.market.p2_freshness_demo import fixture

    origin = "/v1/local/quote-freshness"
    sample = origin + "/sample"
    mime = {"Content-Type": "application/octet-stream"}
    data = fixture()
    with local(tmp_path / "desktop") as h:
        with _state(h).comparison_lock:
            assert h.post(origin, content=data, headers=mime).status_code == 409
            assert h.get(sample).status_code == 409
        result = h.post(origin, content=data, headers=mime)
        assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
        demo = h.get(sample).json()
        assert result.json() == demo | {"mode": "local"}
        assert demo["mode"] == "synthetic" and demo["observation_days"] == 0
        assert demo["permission_granted"] is False
        assert [v["total"]["due"] for v in demo["profiles"]] == [14220, 2844, 474]
        assert len(result.content) < 30_000
        for value in ("SRC99", "600667", "2025-03-27", "09:30", "symbol", "last_fen"):
            assert value not in result.text
        assert h.post(origin, content=data).status_code == 415
        assert (
            h.post(
                origin, content=b"X", headers=mime | {"Content-Length": str(4 * 1024**2 + 1)}
            ).status_code
            == 413
        )
        for failure in (
            h.post(origin, headers=mime, content=b"PRIVATE"),
            h.post(origin, headers=mime, content=data, params={"cutoff": "PRIVATE"}),
        ):
            assert failure.status_code == 422
            assert "PRIVATE" not in failure.text and "synthetic" not in failure.text
        assert h.get("/v1/local/editions").json() == []
        assert h.get("/v1/research").json()["requests"] == 0
        assert h.get("/v1/local/pilot").json()["revision"] == 0
        del h.headers["X-Stock-Database"]
        assert h.get(sample).status_code == 403
        assert h.post(origin, content=data, headers=mime).status_code == 403
    with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
        assert remote.get(sample).status_code == 403
        assert remote.post(origin, content=data, headers=mime).status_code == 403


def test_joint_clocks_two_bounded_files_no_records_and_no_remote_access(tmp_path):
    from services.market.export_table import MAX_BYTES
    from services.market.p2_freshness_demo import fixture
    from services.market.p2_joint_demo import other

    origin = "/v1/local/joint-clocks"
    sample = origin + "/sample"
    mime = {"Content-Type": "application/octet-stream"}
    left, right = fixture(), other()
    raw = len(left).to_bytes(4, "big") + left + right
    with local(tmp_path / "joint") as h:
        with _state(h).comparison_lock:
            assert h.get(sample).status_code == 409
            assert h.post(origin, content=raw, headers=mime).status_code == 409
        for path, body in [
            (origin, b"PRIVATE"),
            (origin, b"\x00\x00\x00\x00PRIVATE"),
            (origin, len(left).to_bytes(4, "big") + left + left),
            (origin + "?track=PRIVATE", raw),
        ]:
            response = h.post(path, content=body, headers=mime)
            assert response.status_code == 422
            assert "PRIVATE" not in response.text and "synthetic" not in response.text
        assert h.get(sample + "?cutoff=00").status_code == 422
        assert h.post(origin, content=raw).status_code == 415
        too_large = mime | {"Content-Length": str(2 * MAX_BYTES + 5)}
        assert h.post(origin, content=b"x", headers=too_large).status_code == 413
        response = h.post(origin, content=raw, headers=mime)
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        assert len(response.content) < 60000
        demo = h.get(sample).json()
        for key in ("left", "right"):
            assert demo[key]["mode"] == "synthetic"
            assert demo[key]["permission_granted"] is False and demo[key]["observation_days"] == 0
            demo[key]["mode"] = "local"
        assert response.json() == demo
        assert demo["profiles"][0]["total"]["price_difference"] == 1
        assert demo["profiles"][2]["total"]["equal"] == 0
        assert not any(
            t in response.text for t in ("600667", "SRC98", "SRC99", "2025-03", "09:31", "last_fen")
        )
        assert h.get("/v1/local/editions").json() == []
        assert h.get("/v1/research").json()["requests"] == 0
        assert h.get("/v1/local/pilot").json()["revision"] == 0
        del h.headers["X-Stock-Database"]
        assert h.get(sample).status_code == 403
        assert h.post(origin, content=raw, headers=mime).status_code == 403
    with TestClient(build_api(tmp_path / "other", TOKEN), headers=AUTH) as remote:
        assert remote.get(sample).status_code == 403
        assert remote.post(origin, content=raw, headers=mime).status_code == 403
