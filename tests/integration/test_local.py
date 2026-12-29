"""A personal file never joins the demo tape, reports, remote service or model inputs."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from threading import Event

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from apps.server.api import build_api
from packages.contracts.local import ImportCommit
from services.foundation.backup import DATABASE, backup, restore
from services.foundation.storage import Conflict, Store
from services.market.local_history import LocalHistory, list_editions, series
from services.research import model_probe
from services.research.model_probe import ProbeResult, Receipt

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
        con.executescript(
            "DROP TABLE daily_points; DROP TABLE daily_editions; PRAGMA user_version=3;"
        )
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
