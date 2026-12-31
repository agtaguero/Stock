from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from apps.server.api import build_api
from apps.server.realtime import DATASET, LAST, playback_schedule, snapshot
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
            assert client.get("/v1/health").json()["subscriptions"] == 1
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
    assert client.get("/v1/health").json()["subscriptions"] == 0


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


@pytest.mark.parametrize("once,expected", [(True, 1), (False, 3)])
def test_test_alert_receipt_recoverable_even_if_push_lost(client, once, expected):
    from apps.server.realtime import tick

    prefs = client.get("/v1/preferences/demo").json()
    prefs["alerts"] = [
        {
            "symbol": "DEMO01",
            "id": "test-09-30",
            "metric": "price",
            "direction": "above",
            "value": 34.93,
            "enabled": True,
            "once": once,
        }
    ]
    assert (
        client.put(
            "/v1/preferences/demo", json=prefs, headers={"Idempotency-Key": "test-alert"}
        ).status_code
        == 200
    )
    store = client.app.state.store
    # Simulate the wire breaking after SQLite commit but before the client sees the frame.
    lost = tick(7, store, "demo")
    assert len(lost.notices) == 1
    assert not tick(7, store, "demo").notices
    for sequence in (41, 54):
        tick(sequence, store, "demo")
    assert client.get("/v1/notices/demo?at=09:30:07").json() == []
    assert client.get("/v1/notices/personal?at=17:20:00").json() == []
    latest = client.get("/v1/notices/demo?at=09:30:55").json()
    assert len(latest) == expected and latest[-1] == lost.notices[0].model_dump()
    assert len({row["id"] for row in latest}) == expected


@pytest.mark.parametrize("period,kind", [("day", "history"), ("minute", "minute")])
def test_frozen_worker_result(client, period, kind):
    saved = client.post("/v1/history/" + period, json={}).json()
    payload = {"kind": kind, "batchId": saved["id"]}
    response = client.post("/v1/verify", json=payload)
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["batch_id"] == saved["id"] and report["file_sha256"] == saved["sha256"]
    if period == "day":
        assert report["comparable_close_yuan"] == [34.98, 34.90, 35.70]
        assert report["return_pct"] == pytest.approx(2.0583190395)
    else:
        assert report["volume_ratio"] == 8.06 and report["volume_shares"] == 564200
    bad = client.post("/v1/verify", json={**payload, "symbol": "DEMO02"})
    assert bad.status_code == 422
    path = client.app.state.store.root / saved["path"]
    path.write_bytes(b"damaged fixture")
    assert client.post("/v1/verify", json=payload).status_code == 503


def test_unauthorized_task_or_injected_path_is_rejected(client):
    assert client.post("/v1/verify", json={"kind": "eval"}).status_code == 422
    assert (
        client.post("/v1/verify", json={"kind": "fixture", "path": "elsewhere"}).status_code == 422
    )
    result = client.post("/v1/verify", json={"kind": "stress"}).json()
    assert result["load"]["quote_count"] == 5000
    assert result["load"]["history_count"] == 5000
    assert result["mean_price_yuan"] == 11 and result["return_pct"] == 20
    assert result["volume_ratio"] == 8.06


def test_audit_never_republishes_and_report_survives_restart(client, tmp_path):
    record = client.post("/v1/history/day", json={}).json()
    key = record["id"]
    assert client.post(f"/v1/history/day/{key}/verify", json={}).json() == record
    assert client.post(f"/v1/history/minute/{key}/verify", json={}).status_code == 404
    assert client.get("/v1/runs").json() == []
    response = client.post("/v1/verify", json={"kind": "history", "batchId": key}).json()
    entries = client.get("/v1/runs").json()
    assert len(entries) == 1
    assert entries[0]["id"] == response["run_id"]
    assert entries[0]["report"]["batch_id"] == key
    assert entries[0]["report"]["resources"]["wall_ms"] > 0
    assert entries[0]["report"]["dataset_id"] == response["dataset_id"]
    assert client.get("/v1/health").json()["daily"] == record
    with closing(Store(tmp_path, ["DEMO01"])) as resumed:
        assert [item.model_dump() for item in resumed.runs()] == entries


def test_clock_and_large_quantity(client):
    from apps.server.realtime import tick

    assert client.get("/v1/snapshot", params={"at": "09:3１:00"}).status_code == 422
    prefs = client.get("/v1/preferences/demo").json()
    prefs["alerts"] = [
        {
            "symbol": "DEMO01",
            "id": "large",
            "metric": "volume",
            "direction": "above",
            "value": 22196401,
            "enabled": True,
        }
    ]
    assert (
        client.put(
            "/v1/preferences/demo", json=prefs, headers={"Idempotency-Key": "quantity-rule"}
        ).status_code
        == 200
    )
    receipt = tick(18127, client.app.state.store, "demo").notices[0]
    assert "22,196,401股" in receipt.title


def test_backup_is_confined_to_the_servers_data_root(client):
    result = client.post("/v1/backup", json={})
    assert result.status_code == 200
    data = result.json()
    assert data["folder"].startswith("backups/") and data["batches"] == 0
    receipt = client.app.state.store.root / data["folder"] / "guanchao-backup.json"
    assert receipt.is_file()


def test_database_change_rejected_before_any_mutation(client):
    original = client.get("/v1/preferences/personal").json()
    response = client.put(
        "/v1/preferences/personal",
        json=original,
        headers={"X-Stock-Database": "a-different-database", "Idempotency-Key": "db-change"},
    )
    assert response.status_code == 409
    assert client.get("/v1/preferences/personal").json() == original


@pytest.mark.parametrize("period", ["1d", "5d", "day", "week", "month"])
def test_focus_ticks_match_full_reads_at_session_and_receipt_boundaries(client, period):
    from apps.server.realtime import focus_update
    from services.market import demo

    session = client.get("/v1/health").json()["instance"]
    symbols = ["DEMO01", "DEMO02", "DEMO03", "DEMO04"]
    url = (
        f"/v1/stream?dataset={DATASET}&library=demo&session={session}"
        f"&after={snapshot(TIME).sequence}&period={period}"
        + "".join(f"&focus={s}" for s in symbols)
    )
    with client.websocket_connect(url) as ws:
        frame = ws.receive_json()
        assert frame["delta"]["at"] == "10:33:00"
        assert [patch["quote"]["symbol"] for patch in frame["focus"]] == symbols
        assert "bars" not in str(frame)
        for patch, symbol in zip(frame["focus"], symbols, strict=True):
            expected = client.get(f"/v1/detail/{symbol}?at=10:33:00&period={period}").json()
            bars = expected.pop("bars")
            assert patch == dict(expected, period=period, total=len(bars), recent=bars[-2:])
    for before, after in [
        ("09:30:00", "09:30:01"),
        ("10:32:59", "10:33:00"),
        ("10:33:00", "10:33:01"),
        ("10:33:04", "10:33:05"),
        ("11:29:59", "11:30:00"),
        ("12:59:59", "13:00:00"),
        ("14:59:59", "15:00:00"),
        ("17:19:59", "17:20:00"),
    ]:
        previous = demo.detail("DEMO01", before, period)["bars"]
        patch = focus_update("DEMO01", after, period).model_dump()
        assert patch.pop("period") == period
        total, recent = patch.pop("total"), patch.pop("recent")
        assert len(previous) <= total <= len(previous) + 1
        assert len(recent) == min(2, total)
        patch["bars"] = previous[: total - len(recent)] + recent
        assert patch == demo.detail("DEMO01", after, period)


@pytest.mark.parametrize(
    "query",
    [
        "focus=DEMO99",
        "focus=DEMO01&focus=DEMO01",
        "focus=DEMO01&focus=DEMO02&focus=DEMO03&focus=DEMO04&focus=DEMO05",
        "focus=DEMO01&period=unsupported",
    ],
)
def test_rejects_unknown_duplicate_or_oversized_focus(client, query):
    instance = client.get("/v1/health").json()["instance"]
    url = f"/v1/stream?dataset={DATASET}&library=demo&session={instance}&after=0&{query}"
    with pytest.raises(WebSocketDisconnect), client.websocket_connect(url):
        pytest.fail("unexpected focus accepted")
    assert client.get("/v1/health").json()["subscriptions"] == 0


def test_replay_quality_is_isolated_and_has_no_future_values(client):
    initial = client.get("/v1/snapshot?at=10:00:07").json()
    path = "/v1/diagnostics/source?step="
    after = client.get(path + "7").json()
    assert after["outcome"] == "backfill" and after["price"] == 10.01
    before = client.get(path + "6").json()
    assert before["at"] == "10:00:17" and before["price"] == 10.04
    assert "10.01" not in str(before) and "10:00:18" not in str(before)
    last = client.get(path + str(before["steps"] - 1)).json()
    assert last["accepted"] and last["source"] == "A"
    assert (
        client.get(path + "-1").status_code
        == client.get(path + str(last["steps"])).status_code
        == 422
    )
    assert client.get("/v1/snapshot?at=10:00:07").json() == initial
    assert client.get("/v1/health").json()["subscriptions"] == 0


def test_last_trigger_precedes_the_recent_page_and_respects_clock_library_and_revision(client):
    from services.foundation.storage import notice_prefix

    prefs = client.get("/v1/preferences/demo").json()
    rules = [
        dict(
            id=name,
            symbol="DEMO01",
            metric="price",
            direction="above",
            value=34.93,
            enabled=True,
            once=first,
        )
        for name, first in (("price:once", True), ("price:repeat", False))
    ]
    prefs["alerts"] = rules
    prefs = client.put(
        "/v1/preferences/demo", json=prefs, headers={"Idempotency-Key": "activity-01"}
    ).json()
    store = client.app.state.store

    def write(rule, dataset, key, at):
        return store.record_notice(
            notice_prefix(dataset, "demo", rule) + key,
            "澄远动力",
            at,
            library="demo",
            revision=prefs["revision"],
        )

    assert write("price:once", DATASET, "once", "09:30:08")
    assert not write("price:once", DATASET, "once", "09:30:10")
    for i in range(51):
        assert write("price:repeat", DATASET, str(i), f"09:31:{i:02d}")
    assert write("price:repeat", "older-dataset", "99", "09:32:00")

    def read(at, library="demo"):
        result = client.get(f"/v1/alert-activity/{library}?at={at}")
        assert result.status_code == 200
        out = result.json()
        assert out["library"] == library and out["at"] == at
        return out

    before = read("09:30:07")
    assert before["latest"] == before["recent"] == []
    after = read("09:32:00")
    assert len(after["recent"]) == 50
    assert after["revision"] == prefs["revision"]
    assert all(row["at"] > "09:30:08" for row in after["recent"])
    assert {r["ruleId"]: r["at"] for r in after["latest"]} == {
        "price:once": "09:30:08",
        "price:repeat": "09:31:50",
    }
    assert read("09:30:08")["latest"] == [{"ruleId": "price:once", "at": "09:30:08"}]
    assert read("09:32:00", "personal")["latest"] == []
    prefs["alerts"] = []
    assert (
        client.put(
            "/v1/preferences/demo", json=prefs, headers={"Idempotency-Key": "activity-02"}
        ).status_code
        == 200
    )
    removed = read("09:32:00")
    assert removed["revision"] == prefs["revision"] + 1
    assert not removed["latest"]
    assert removed["recent"] == after["recent"]


def test_full_market_test_clock_is_immutable_and_never_transfers_history(client):
    from apps.server.load import load_sample
    from apps.server.realtime import snapshot

    current = snapshot("14:32:08").model_dump()
    previous = [round(q["price"] * 100) for q in load_sample()["quotes"]]
    assert len(previous) == 5000
    first = None
    for seq in [1, 2, 3, 4]:
        r = client.get("/v1/load/tick", params={"sequence": seq})
        assert r.status_code == 200 and len(r.content) < 32000
        tick = r.json()
        assert set(tick) == {"dataset", "at", "sequence", "pricesFen"}
        assert tick["dataset"] == "p0-load/v1" and tick["sequence"] == seq
        assert tick["at"] == f"14:32:{8 + seq:02d}"
        assert all(
            abs(before - after) == 1
            for before, after in zip(previous, tick["pricesFen"], strict=True)
        )
        previous = tick["pricesFen"]
        first = first or tick
    assert client.get("/v1/load/tick?sequence=600").json()["at"] == "14:42:08"
    assert client.get("/v1/load/tick?sequence=1").json() == first
    for bad in [0, 601, -1, "wrong"]:
        assert client.get("/v1/load/tick", params={"sequence": bad}).status_code == 422
    assert (
        client.get(
            "/v1/load/tick?sequence=1", headers={"authorization": "Bearer invalid"}
        ).status_code
        == 401
    )
    assert client.get("/v1/snapshot?at=14:32:08").json() == current
    assert not client.get("/v1/health").json()["busy"]


def test_reconnect_counts_only_first_interrupted_wait(client, monkeypatch):
    import asyncio

    from apps.server import api

    session = client.get("/v1/health").json()["instance"]
    url = f"/v1/stream?dataset={DATASET}&library=demo&session={session}&after={LAST - 3}"
    actual = []
    original = asyncio.wait_for

    async def observe(awaitable, timeout):
        if getattr(awaitable, "__qualname__", "") == "WebSocket.receive":
            actual.append(timeout)
        return await original(awaitable, timeout)

    monkeypatch.setattr(api.asyncio, "wait_for", observe)
    for query, first in (("", 0.005), ("&outage_ms=2", 0.003), ("&outage_ms=1000", 0.0005)):
        actual.clear()
        # Zero dispatch cost isolates how much of the first interval outage_ms consumes.
        clock = iter([0, first, first + 0.005, first + 0.010])
        monkeypatch.setattr(api, "monotonic", clock.__next__)
        with client.websocket_connect(url + query) as ws:
            received = [ws.receive_json()["delta"]["sequence"] for _ in range(3)]
            assert received == [LAST - 2, LAST - 1, LAST]
        assert actual == pytest.approx([first, 0.005, 0.005])
    for invalid in ("-1", "1.2", "1001"):
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect(url + "&outage_ms=" + invalid),
        ):
            pytest.fail("invalid elapsed wait")


def test_experiment_closes_at_validation_and_honors_holdout_revision(client):
    url = "/v1/trial/DEMO01?at="
    assert client.get(url + "15:19:59").status_code == 404
    assert client.get("/v1/trial/DEMO02?at=17:20:00").status_code == 404
    trial = client.get(url + "15:20:00").json()
    assert (
        trial["eventId"] == client.get("/v1/detail/DEMO01?at=15:20:00").json()["trial"]["eventId"]
    )
    assert trial["curve"][-1] == {"day": "12-28", "netMilli": 4200, "benchmarkMilli": 5000}
    samples = trial["samples"]
    assert len(samples) == len(set(x["id"] for x in samples)) == 86
    assert [(x["id"], x["name"], x["day"]) for x in samples if x["cohort"] == "pending"] == [
        ("L080", "南埔航运", "12-09"),
        ("L081", "海川精工", "12-09"),
    ]
    assert sum(x["cohort"] == "seen" for x in samples) == 29
    assert (
        samples[36]["id"] == "L037"
        and samples[36]["day"] == "06-22"
        and samples[36]["name"] == "海川精工"
    )
    assert "v3.2" not in client.get(url + "10:33:01").text


def test_demo_book_reconciles_on_same_price_clock_and_once_per_fill(client):
    def state(t):
        return client.get("/v1/snapshot?at=" + t).json()

    before = state("14:08:59")["portfolio"]
    after = state("14:09:00")["portfolio"]
    assert before == state("09:30:00")["portfolio"]
    assert before["cashFen"] - after["cashFen"] == 700 * 3120
    delta = {
        r["symbol"]: r["shares"] - old["shares"]
        for r, old in zip(after["positions"], before["positions"], strict=True)
        if old != r
    }
    assert delta == {"DEMO03": 700}
    last = state("17:20:00")
    assert last["portfolio"] == after
    shares = {q["symbol"]: q for q in last["quotes"]}
    assert {shares[p["symbol"]]["name"]: p["shares"] for p in after["positions"]} == {
        "青禾制造": 2900,
        "远舟医药": 3600,
        "北榆食品": 5500,
        "松云材料": 4000,
        "白杉光学": 1900,
        "云桥电力": 9200,
        "南埔航运": 5000,
        "海川精工": 2200,
        "衡岳仪器": 1600,
        "栖川新材": 3500,
    }
    assert (
        sum(round(shares[p["symbol"]]["price"] * 100) * p["shares"] for p in after["positions"])
        + after["cashFen"]
        == 103_428_000
    )
    assert all(
        sum(p["targetBp"] for p in after["positions"] if p["team"] == team) == 3000
        for team in "ABC"
    )
    session = client.get("/v1/health").json()["instance"]
    prefix = f"/v1/stream?dataset={DATASET}&library=demo&session={session}&after="
    with client.websocket_connect(prefix + str(state("14:08:59")["sequence"])) as ws:
        trade = ws.receive_json()["delta"]
        assert trade["portfolio"] == after
        assert trade["discoveries"][0]["event"]["title"] == "已成交 700 股"
        steady = ws.receive_json()["delta"]
        assert steady["portfolio"] is None and steady["discoveries"] is None


def test_playback_limits_late_work_without_bursts_or_long_term_drift():
    # Ordinary dispatch work must not add 60 ms of drift on every second.
    due = 1.0
    for i in range(1000):
        delivered = due + (i % 7) / 100
        due, pause = playback_schedule(due, delivered, 1.0)
        assert 0.90 <= pause <= 1
        assert delivered + pause == pytest.approx(due)
    assert due == pytest.approx(1001.0)
    assert playback_schedule(5, 4.999, 1) == pytest.approx((5.999, 1))
    assert playback_schedule(5, 5.25, 1) == pytest.approx((6, 0.9))
    assert playback_schedule(5, 6, 1) == (7, 1)
    assert playback_schedule(5, 80, 1) == (81, 1)
    assert playback_schedule(5, 5.125, 0.250) == pytest.approx((5.25, 0.225))


@pytest.mark.parametrize("delay", [0, 0.03, 0.10, 0.35, 0.8907, 0.9999])
@pytest.mark.parametrize("period", [1, 0.25, 0.005])
def test_short_stalls_are_recovered_over_multiple_ticks_without_bursts(delay, period):
    due = 10.0
    delivered = due + period * delay
    for step in range(1, 12):
        due, pause = playback_schedule(due, delivered, period)
        assert 0.9 * period <= pause <= period
        delivered += pause
        assert due == pytest.approx(10 + step * period)
        assert delivered - due == pytest.approx(max(0, delay - 0.1 * step) * period, abs=1e-10)


def test_sustained_overload_rebases_instead_of_replaying_a_backlog():
    due = delivered = 1.0
    rebases = 0
    for _ in range(100):
        delivered += 0.28
        prior = due
        due, pause = playback_schedule(due, delivered, 1)
        if delivered - prior >= 1:
            assert pause == 1 and due == delivered + 1
            rebases += 1
        else:
            assert due == prior + 1
        assert 0.9 <= pause <= 1
        delivered += pause
    assert 0 < rebases < 100
    for _ in range(11):
        due, pause = playback_schedule(due, delivered, 1)
        delivered += pause
    assert delivered == pytest.approx(due)


def test_subperiod_delay_survives_the_first_bounded_wait(client, monkeypatch):
    import asyncio

    from apps.server import api

    # 5 ms cadence, one overrun of 1.7 ms. Keep the original deadline
    # through three 4.5 ms waits, one 4.8 ms wait and a normal wait.
    observed = []
    original = asyncio.wait_for

    async def observe(awaitable, timeout):
        if getattr(awaitable, "__qualname__", "") == "WebSocket.receive":
            observed.append(timeout)
        return await original(awaitable, timeout)

    clock = iter([20.0 + x / 1000 for x in (0, 6.7, 11.2, 15.7, 20.2, 25, 30)])
    monkeypatch.setattr(api, "monotonic", clock.__next__)
    monkeypatch.setattr(api.asyncio, "wait_for", observe)
    session = client.get("/v1/health").json()["instance"]
    url = f"/v1/stream?dataset={DATASET}&library=demo&session={session}&after={LAST - 6}"
    with client.websocket_connect(url) as ws:
        assert [ws.receive_json()["delta"]["sequence"] for _ in range(6)] == list(
            range(LAST - 5, LAST + 1)
        )
    assert observed == pytest.approx([0.005, 0.0045, 0.0045, 0.0045, 0.0048, 0.005])


def test_stream_rebases_after_stall_and_resets_schedule_for_a_new_cursor(client, monkeypatch):
    import asyncio

    from apps.server import api

    session = client.get("/v1/health").json()["instance"]
    url = f"/v1/stream?dataset={DATASET}&library=demo&session={session}&after={LAST - 5}"
    actual = []
    original = asyncio.wait_for

    async def observe(awaitable, timeout):
        if getattr(awaitable, "__qualname__", "") == "WebSocket.receive":
            actual.append(timeout)
        return await original(awaitable, timeout)

    monkeypatch.setattr(api.asyncio, "wait_for", observe)
    for query, first in (("&outage_ms=1000", 0.0005), ("", 0.005)):
        # 0.2 ms normal work, a larger overrun, a long pause, then on-time dispatch.
        start = 10.0
        clock = iter([start] + [start + first + s for s in (0.0002, 0.007, 1.0, 1.005, 1.010)])
        monkeypatch.setattr(api, "monotonic", clock.__next__)
        actual.clear()
        with client.websocket_connect(url + query) as ws:
            assert [ws.receive_json()["delta"]["sequence"] for _ in range(5)] == list(
                range(LAST - 4, LAST + 1)
            )
        assert actual == pytest.approx([first, 0.0048, 0.0045, 0.005, 0.005])


def test_team_intake_projection_excludes_later_evidence(client):
    url = "/v1/intake?at="
    assert client.get(url + "17:20:01").status_code == 422
    assert client.get(url + "10:33:01", headers={"Authorization": ""}).status_code == 401
    after = client.get(url + "17:20:00").json()
    assert len(after["notes"]) == 31 and len(after["tasks"]) == 12
    assert len(client.get(url + "10:33:00").json()["notes"]) == 8
    at = client.get(url + "10:33:01")
    rows = at.json()["notes"]
    assert len(rows) == 9 and rows[-1]["decision"] is None
    assert rows[-1]["original"].startswith("10:32") and rows[-1]["happened"] == "10:33:00"
    assert all(v not in at.text for v in ("CY", "放量能持续吗", "10:33:05", "35.82", "大单监控"))
    assigned = client.get(url + "10:33:05").json()
    assert assigned["notes"][-1]["decision"]["topic"] == assigned["tasks"][-1]["key"] == "CY"
    assert client.get(url + "10:33:01").json() == at.json()


def test_intake_round_redaction_is_upstream_of_the_desktop(client):
    url = "/v1/intake?at="
    assert client.get(url + "13:55:59").json()["rounds"] == []
    locked = client.get(url + "14:20:00").json()["rounds"][0]
    assert all(p["rule"] is p["view"] is p["challenge"] is None for p in locked["positions"])
    shown = client.get(url + "14:24:00").json()["rounds"][0]
    assert shown["positions"][2]["challenge"] == {"at": "13:58:00", "channel": "qwen"}
    assert shown["positions"][2]["rule"] == {"at": "14:20:00", "limitBp": 1200, "excessBp": 160}
    assert not shown["memos"]
    archived = client.get(url + "17:20:00").json()["rounds"][1]
    assert archived["positions"][2]["late"] == "16:41:00"
    assert archived["positions"][2]["view"] is None
    assert len(archived["memos"]) == 2
    assert "本轮迟交的第三方" not in str(archived)
    sealed = client.get(url + "16:19:59").json()["rounds"][1]
    assert [p["status"] for p in sealed["positions"]] == ["sealed", "sealed", "writing", "absent"]
    assert all(
        p["view"] is p["manager"] is p["channel"] is p["late"] is None for p in sealed["positions"]
    )
    assert not sealed["memos"]
    now = client.get(url + "16:20:00").json()["rounds"][1]
    assert now["positions"][1]["view"]["stance"] == "test"
    assert now["positions"][2]["status"] == "missed" and now["positions"][2]["late"] is None
    assert now["memos"] == archived["memos"][:1]
    assert client.get(url + "16:19:59").json()["rounds"][1] == sealed


def test_sampling_findings_do_not_backfill_the_draw(client):
    url = "/v1/intake?at="
    assert client.get(url + "16:29:59").json()["audit"] is None
    summary = client.get(url + "16:45:00").json()["audit"]
    assert len(summary["selected"]) == 10
    assert summary["reported"] == "16:45:00"
    before = client.get(url + "16:44:59").json()["audit"]
    assert [dict(n, finding=None) for n in summary["selected"]] == before["selected"]
    assert before["reported"] is None
    assert client.get(url + "16:30:00").json()["audit"] == before
