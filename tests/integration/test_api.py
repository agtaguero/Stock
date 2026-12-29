from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from apps.server.api import build_api
from apps.server.realtime import DATASET, LAST, snapshot
from services.foundation.lock import directory_lock
from services.foundation.storage import Conflict, Store

TOKEN = "local-fixture-" * 3
AUTH = {"Authorization": "Bearer " + TOKEN}
TIME = "10:32:59"


@pytest.fixture
def client(tmp_path):
    with TestClient(build_api(tmp_path, TOKEN, interval=0.005), headers=AUTH) as http:
        yield http


def test_auth_and_handshake(client):
    h = client.get("/v1/health")
    info = h.json()
    assert h.headers["X-Stock-Instance"] == info["instance"]
    assert info["protocol"] == 1 and info["dataset"] == DATASET
    assert info["source"] == "fixture" and not info["ai"] and not info["trading"]
    assert client.get("/v1/health", headers={"authorization": "Bearer invalid"}).status_code == 401
    assert client.get("/v1/health", headers={"Origin": "https://example.org"}).status_code == 401
    assert TOKEN not in h.text
    assert client.get("/openapi.json").status_code == 404
    assert client.get("/v1/snapshot?at=17:20:01").status_code == 422
    assert client.get("/v1/detail/DEMO98?at=11:00:05").status_code == 404


def test_page_is_bound_to_time_and_instance(client):
    q = client.get("/v1/snapshot", params={"at": TIME}).json()
    params = {"at": TIME, "limit": 5}
    rows = []
    while True:
        page = client.get("/v1/quotes", params=params).json()
        assert page["sequence"] == q["sequence"]
        rows.extend(page["quotes"])
        if page["nextOffset"] is None:
            break
        params.update(offset=page["nextOffset"], baseline=page["snapshotId"])
    assert rows == q["quotes"]
    params.update(at="10:33:00")
    assert client.get("/v1/quotes", params=params).status_code == 409


def test_stream_carries_only_changes_and_can_resume(client):
    session = client.get("/v1/health").json()["instance"]
    prefix = f"/v1/stream?dataset={DATASET}&library=demo&session={session}&after="
    start = snapshot(TIME)
    quotes = {q.symbol: q.model_dump() for q in start.quotes}
    for i in range(2):
        with client.websocket_connect(prefix + str(start.sequence + i)) as ws:
            frame = ws.receive_json()
            delta = frame["delta"]
            assert delta["sequence"] == start.sequence + i + 1 and "bars" not in str(delta)
            quotes.update({q["symbol"]: q for q in delta["quotes"]})
            assert list(quotes.values()) == snapshot(delta["at"]).model_dump()["quotes"]
    with (
        client.websocket_connect(prefix + str(LAST)) as ws,
        pytest.raises(WebSocketDisconnect) as err,
    ):
        ws.receive_json()
    assert err.value.code == 1000
    with client.websocket_connect(prefix + "-1") as ws, pytest.raises(WebSocketDisconnect) as err:
        ws.receive_json()
    assert err.value.code == 4409
    with (
        pytest.raises(WebSocketDisconnect),
        client.websocket_connect(prefix + "0", headers={"Authorization": "bad"}),
    ):
        pytest.fail("unauthorized stream accepted")


def test_idempotent_compare_and_swap_is_scoped_to_library(tmp_path):
    original = build_api(tmp_path, TOKEN)
    url = "/v1/preferences/personal"
    operation = {"Idempotency-Key": "sample-operation"}
    with TestClient(original, headers=AUTH) as client:
        before = client.get("/v1/health").json()
        prefs = client.get(url).json()
        assert prefs["groups"][0]["symbols"] == []
        prefs["groups"][0]["symbols"] = ["DEMO02", "DEMO04"]
        prefs["groups"].append({"name": "观察", "symbols": ["DEMO03"]})
        result = client.put(url, json=prefs, headers=operation).json()
        assert result == {**prefs, "revision": 1}
        assert client.put(url, json=prefs, headers=operation).json() == result
        assert client.put(url, json=result, headers=operation).status_code == 409
        assert (
            client.put(url, json=prefs, headers={"Idempotency-Key": "other-window"}).status_code
            == 409
        )
        assert client.put(url, json=result).status_code == 422
        assert len(client.get("/v1/preferences/demo").json()["groups"][0]["symbols"]) == 13
    with TestClient(build_api(tmp_path, TOKEN), headers=AUTH) as restarted:
        h = restarted.get("/v1/health").json()
        assert h["database"] == before["database"] and h["instance"] != before["instance"]
        assert restarted.get(url).json() == result
        assert restarted.put(url, json=prefs, headers=operation).json() == result


def test_only_one_writer_wins(tmp_path):
    with directory_lock(tmp_path):
        with pytest.raises(RuntimeError), directory_lock(tmp_path):
            pytest.fail("second owner")
        store = Store(tmp_path, ["DEMO01"])
        prefs = store.preferences("personal")

        def save(i):
            try:
                return store.save("personal", prefs, str(i)).revision
            except Conflict:
                return 0

        with ThreadPoolExecutor(5) as workers:
            assert sum(workers.map(save, range(10))) == 1
        store.close()


def test_prepare_idempotent(client):
    entry = client.post("/v1/history/day", json={})
    assert entry.status_code == 200, entry.text
    saved = entry.json()
    assert saved["count"] == 5796
    assert client.post("/v1/history/day", json={}).json() == saved
    assert client.get("/v1/health").json()["daily"] == saved
    assert (
        client.post("/v1/verify", json={"kind": "history", "batchId": "unknown"}).status_code == 404
    )
