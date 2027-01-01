"""Synthetic pilot control, timing and recovery with the same database as the desktop."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from apps.server.api import build_api
from packages.contracts.pilot import PilotCommand
from services.following import fixtures
from services.following.delay import Quote, compare
from services.following.inbox import Inbox, Subscription
from services.following.journal import Pilot
from services.foundation.backup import DATABASE, RECEIPT, backup, restore
from services.foundation.storage import Conflict, Store
from tests.legacy_db import legacy_layout

TOKEN = "synthetic-without-external-permission"
PATH = "/v1/local/pilot"
AUTH = {"Authorization": "Bearer " + TOKEN}


@pytest.fixture
def pilot(tmp_path):
    with closing(Store(tmp_path, [])) as store:
        yield Pilot(store)


def intent(pilot, action, **kwargs):
    return PilotCommand(
        operation=str(uuid4()),
        database=pilot.store.identity,
        scope=pilot.scope,
        revision=pilot.read().revision,
        action=action,
        **kwargs,
    )


def send(pilot, action, **kwargs):
    return pilot.apply(intent(pilot, action, **kwargs))


def follow(pilot, *channels, team="B", action="subscribe"):
    for channel in channels:
        send(pilot, action, team=team, channel=channel)


def delivery(status, channel):
    order = next(e for e in status.follow.timeline if e.kind == "order")
    return next(item for item in order.deliveries if item.channel == channel)


def test_read_does_not_run_a_study_accept_an_order_or_start_tracking(pilot):
    s = pilot.read()
    assert s.revision == 0 and not s.follow.actions and not s.follow.timeline
    assert len(s.follow.subscriptions) == 10
    assert not any(x.subscribed or x.retained for x in s.follow.subscriptions)
    assert s.research.cloud.requests == 0 and s.research.cloud.status == "paused"
    follow(pilot, "phone", "email")
    for provider in ("openai", "qwen", "deepseek"):
        result = send(pilot, "run", provider=provider, scenario="normal")
        assert result.research.cloud.provider == provider
        assert (
            not result.research.cloud.externalRequests and not result.research.cloud.localFallback
        )
        study = result.research.study
        assert (study.grossBp - study.costBp, study.netBp - study.benchmarkBp) == (420, -80)
        assert study.orderCount == 0 and study.status == "failed" and study.verified
        assert not result.follow.run and not result.follow.timeline
    entries = pilot.archive().entries
    assert len(entries) == 5
    assert entries[-1].message.startswith("B 队 · 手机")
    assert entries[0].message.startswith("DeepSeek · 正常")


def test_notifications_and_time_ladder_are_a_separate_fixed_order(pilot):
    follow(pilot, "phone", "email")
    state = send(pilot, "play").follow
    assert state.phase == "cancelled" and state.externalSends == 0
    plan, order, a, b, cancel = state.timeline
    assert "尚未委托" in plan.title and "尚未成交" in order.title
    assert [e.kind for e in state.timeline] == ["plan", "order", "fill", "fill", "cancel"]
    assert not a.deliveries and len(b.deliveries) == 2
    assert [e.filledShares for e in (order, a, b, cancel)] == [0, 300, 700, 700]
    assert b.averageFen == cancel.averageFen == (300 * 2040 + 400 * 2047) // 700
    for e in (order, a, b, cancel):
        assert e.filledShares + e.cancelledShares + e.remainingShares == 1400
        assert all(item.version == e.version and item.eventId == e.id for item in e.deliveries)
    assert (cancel.remainingShares, cancel.cancelledShares) == (0, 700)
    assert [d.confirmedAt for d in order.deliveries] == ["09:30:10", "09:30:40"]
    assert state.firstConfirmedAt == "09:30:10"
    assert [(d.start, d.visible, d.askFen, d.differenceFen) for d in state.delay] == [
        ("09:30:00", "09:30:01", 2040, 0),
        ("09:31:10", "09:31:15", 2045, 5),
        ("09:35:10", "09:35:11", 2036, -4),
        ("09:45:10", "09:45:11", 2048, 8),
        ("10:00:10", None, None, None),
    ]
    assert state.delay[-1].status == "计划已失效"
    again = send(pilot, "start").follow
    assert again.firstConfirmedAt is None and again.run == 2 and again.timeline[1].id != order.id


def test_unknown_accepted_or_newer_messages_are_not_delivery_proof(pilot):
    follow(pilot, "phone", "email")
    send(pilot, "start")
    send(pilot, "accept", channel="email")
    pending = send(pilot, "unknown", channel="phone")
    assert not pending.follow.firstConfirmedAt
    assert delivery(pending, "email").state == "accepted"
    assert delivery(pending, "phone").state == "unknown"
    for channel in ("phone", "email"):
        with pytest.raises(Conflict):
            send(pilot, "retry", channel=channel)
    result = send(pilot, "settle")
    assert result.follow.timeline[-1].deliveries[0].state == "confirmed"
    assert result.follow.firstConfirmedAt is None
    assert all(row.status == "送达未证实" for row in result.follow.delay[1:])
    assert all(not item.actions for e in result.follow.timeline for item in e.deliveries)
    with pytest.raises(Conflict):
        send(pilot, "confirm", channel="phone")


def test_only_failure_can_retry_and_only_for_its_channel(pilot):
    follow(pilot, "phone", "email")
    send(pilot, "start")
    first = send(pilot, "confirm", channel="phone")
    failed = send(pilot, "fail", channel="email")
    assert delivery(failed, "email").actions == ["retry"]
    with pytest.raises(Conflict):
        send(pilot, "retry", channel="phone")
    send(pilot, "retry", channel="email")
    accepted = send(pilot, "accept", channel="email")
    assert delivery(accepted, "email").attempts == 2
    done = send(pilot, "confirm", channel="email")
    assert delivery(done, "email").confirmedAt == "09:31:40"
    assert delivery(done, "phone") == delivery(first, "phone")
    assert first.follow.delay == done.follow.delay
    assert send(pilot, "expire").follow.timeline[-1].filledShares == 0


def test_no_retry_storm_and_no_other_team_authority(pilot):
    for team in ("A", "C", "D", "main"):
        follow(pilot, "phone", "email", team=team)
    follow(pilot, "email", action="retain")
    with pytest.raises(Conflict):
        send(pilot, "start")
    follow(pilot, "phone")
    send(pilot, "start")
    for n in range(3):
        s = send(pilot, "fail", channel="phone")
        assert delivery(s, "phone").attempts == n + 1
        if n < 2:
            send(pilot, "retry", channel="phone")
    with pytest.raises(Conflict):
        send(pilot, "retry", channel="phone")
    expired = send(pilot, "expire")
    assert delivery(expired, "phone").state == "expired"
    assert len(expired.follow.timeline[-1].deliveries) == 1
    archived = send(pilot, "stop_all")
    assert all(not x.subscribed and not x.retained for x in archived.follow.subscriptions)


def test_unsubscribed_or_rejoined_channels_do_not_receive_corrections(pilot):
    follow(pilot, "phone", "email")
    result = send(pilot, "play")
    parent = result.follow.timeline[-1]
    follow(pilot, "email", action="unsubscribe")
    follow(pilot, "email")
    updated = send(pilot, "correct").follow
    update = updated.timeline[-1]
    assert update.original == parent.id and update.version == 2 and update.filledShares == 700
    assert [item.channel for item in update.deliveries] == ["phone"]
    assert updated.delay == result.follow.delay
    with pytest.raises(Conflict):
        send(pilot, "correct")


def test_selective_risk_retention_cannot_grant_order_access(pilot):
    follow(pilot, "phone")
    send(pilot, "start")
    send(pilot, "fail", channel="phone")
    follow(pilot, "phone", action="retain")
    follow(pilot, "phone", action="unsubscribe")
    revoked = pilot.read()
    assert delivery(revoked, "phone").state == "revoked"
    assert any(p.retained and not p.subscribed for p in revoked.follow.subscriptions)
    restored = Subscription(channel="phone", team="B", retained=True)
    assert restored.allows("B", "exit", "TEST19") and restored.allows("B", "risk", "TEST19")
    assert not restored.allows("B", "order", "TEST19")
    assert not restored.allows("B", "risk", "TEST20") and not restored.allows("C", "risk", "TEST19")
    restored.generation = 4
    for event in ("discussion", "draft", "backtest", "replay", "unknown"):
        assert not restored.allows("B", event, "TEST19")
    follow(pilot, "phone")
    with pytest.raises(Conflict):
        send(pilot, "retry", channel="phone")
    terminal = send(pilot, "settle")
    assert not terminal.follow.timeline[-1].deliveries
    assert not send(pilot, "correct").follow.timeline[-1].deliveries


def test_same_intent_replays_current_state_and_older_intents_are_refused(pilot):
    follow(pilot, "email")
    command = intent(pilot, "start")
    stale = intent(pilot, "play")
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(pilot.apply, [command] * 5))
    assert {s.revision for s in results} == {2}
    with pytest.raises(Conflict):
        pilot.apply(stale)
    with pytest.raises(Conflict):
        pilot.apply(command.model_copy(update={"action": "play"}))
    sent = send(pilot, "confirm", channel="email")
    assert sent.follow.firstConfirmedAt == "09:30:40"
    assert sent.follow.delay[1].start == "09:31:40"
    assert sent.follow.delay[1].askFen == 2036
    repeat = pilot.apply(command)
    assert repeat.revision == sent.revision and repeat.follow == sent.follow
    assert len(pilot.archive().entries) == 3
    assert not any(p.actions for p in pilot.read(2).follow.subscriptions)
    assert not delivery(pilot.read(2), "email").actions


def test_restart_persists_unknown_state_restore_requires_new_subscriptions(tmp_path):
    source, dest, copy = (tmp_path / name for name in ("source", "backup", "copy"))
    with closing(Store(source, [])) as store:
        pilot = Pilot(store)
        send(pilot, "run", scenario="timeout", provider="qwen")
        follow(pilot, "phone", "email")
        follow(pilot, "phone", action="retain")
        send(pilot, "start")
        send(pilot, "confirm", channel="phone")
        latest = send(pilot, "unknown", channel="email")
        pending = intent(pilot, "confirm", channel="email")
        assert backup(source, dest)["schema"] == 5
    with closing(Store(source, [])) as store:
        assert Pilot(store).read() == latest
    restore(dest, copy)
    with closing(Store(copy, [])) as store:
        pilot = Pilot(store)
        state = pilot.read()
        assert state.revision == latest.revision + 1 and state.follow.restored
        assert state.research.cloud.pending == 1 and not state.research.cloud.externalRequests
        assert (
            delivery(state, "phone").state == "confirmed"
            and delivery(state, "email").state == "revoked"
        )
        assert all(not s.subscribed and not s.retained for s in state.follow.subscriptions)
        assert pilot.archive().entries[0].action == "restore"
        assert pilot.read(latest.revision).follow.delay == latest.follow.delay
        with pytest.raises(Conflict):
            pilot.apply(pending)
        assert not send(pilot, "settle").follow.timeline[-1].deliveries


def test_upgrade_from_18_preserves_a_v4_copy(tmp_path):
    with closing(Store(tmp_path, [])) as store:
        key = store.identity
    with closing(sqlite3.connect(tmp_path / DATABASE)) as db:
        legacy_layout(db, 4)
    with closing(Store(tmp_path, [])) as store:
        assert store.identity == key and not Pilot(store).read().revision
    [copy] = (tmp_path / "backups").glob("*-before-upgrade-*")
    assert json.loads((copy / RECEIPT).read_text())["schema"] == 4
    with closing(sqlite3.connect(copy / DATABASE)) as db:
        assert not db.execute("SELECT name FROM sqlite_master WHERE name LIKE 'pilot_%'").fetchall()


def test_archive_is_paginated_and_does_not_execute_a_command(pilot):
    for _ in range(11):
        follow(pilot, "phone")
        follow(pilot, "phone", action="unsubscribe")
    a = pilot.archive()
    assert a.before == 3 and len(a.entries) == 20
    b = pilot.archive(a.before)
    assert b.before is None and [e.revision for e in b.entries] == [2, 1]
    assert all(e.recordedUtc.endswith("Z") for e in a.entries)
    assert not pilot.read(1).follow.actions and pilot.read().revision == 22
    with pytest.raises(Conflict):
        pilot.read(500)


@pytest.mark.parametrize(
    "patch",
    [
        {"action": "subscribe", "team": "B", "channel": "email", "to": "PRIVATE"},
        {"action": "run", "provider": "local", "scenario": "normal"},
        {"action": "run", "provider": "openai", "scenario": "quota", "token": "PRIVATE"},
        {"action": "start", "team": "A"},
        {"action": "retry"},
        {"action": "trade"},
        {"action": "play", "revision": True},
        {"action": "play", "provider": None},
        {"action": "confirm", "channel": "phone", "receivedAt": "09:30:00"},
        {"action": "play", "shares": 999},
    ],
)
def test_block_unapproved_recipients_quotes_models_and_order_inputs(patch):
    with pytest.raises(ValidationError):
        PilotCommand.model_validate(
            dict(operation=str(uuid4()), database="0" * 32, scope="1" * 32, revision=0) | patch
        )


def test_inbox_api_desktop_only_pinned_and_not_part_of_existing_plans(tmp_path):
    with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
        assert remote.get(PATH).status_code == 403
    with TestClient(build_api(tmp_path / "desktop", TOKEN, desktop=True), headers=AUTH) as client:
        identity = client.get("/v1/health").json()["database"]
        assert client.get(PATH).status_code == 403
        client.headers["X-Stock-Database"] = identity
        assert client.get(PATH, headers={"Origin": "https://example.org"}).status_code == 401
        assert client.get(PATH).json()["revision"] == 0
        personal = client.get("/v1/preferences/personal").json()
        request = dict(
            action="run",
            provider="deepseek",
            scenario="stopped",
            operation=str(uuid4()),
            database=identity,
            scope=client.get(PATH).json()["scope"],
            revision=0,
        )
        endpoint = PATH + "/commands"
        assert client.post(endpoint, json=request | {"database": "0" * 32}).status_code == 409
        refusal = client.post(endpoint, json=request | {"data": "PRIVATE"})
        assert refusal.status_code == 422 and "PRIVATE" not in refusal.text
        result = client.post(endpoint, json=request)
        assert (
            result.status_code == 200 and result.json()["research"]["cloud"]["status"] == "stopped"
        )
        assert client.get(PATH + "/archive").json()["entries"][0]["action"] == "run"
        assert client.get(PATH + "/archive/1").json()["follow"]["actions"] == []
        assert client.get(PATH + "/archive/2").status_code == 409
        assert client.get("/v1/preferences/personal").json() == personal
        health = client.get("/v1/health").json()
        assert not health["ai"] and not health["trading"]
        assert client.get("/v1/research").json()["requests"] == 0


@pytest.mark.parametrize(
    "q", [Quote(0, 1, True), Quote(True, 1, 2), Quote(1, True, 100), Quote(1, 2, 1, 1)]
)
def test_clock_price_and_trading_flags_are_explicit(q):
    with pytest.raises(ValueError, match="Invalid quote"):
        compare((q,), limit_fen=2040, stop_s=60, phone_received_s=0, email_received_s=None)


def test_dedup_is_per_channel_event_and_version():
    inbox = Inbox()
    inbox.subscriptions[0].generation = 1
    inbox.audience = inbox.targets()
    event = fixtures.opened(1)[1]
    inbox.emit(event, delivered_after=None)
    inbox.emit(event, delivered_after=None)
    assert [r.channel for r in event.deliveries] == ["phone"]


def test_same_revision_pending_intent_cannot_leak_across_restored_copies(tmp_path):
    source, archive = tmp_path / "source", tmp_path / "backup"
    with closing(Store(source, [])) as store:
        pilot = Pilot(store)
        follow(pilot, "phone")
        backup(source, archive)
        follow(pilot, "phone", team="A")
        pending = intent(pilot, "subscribe", team="B", channel="email")
    for name in ("one", "two"):
        restore(archive, tmp_path / name)
        with closing(Store(tmp_path / name, [])) as store:
            pilot = Pilot(store)
            s = pilot.read()
            assert s.revision == pending.revision and s.database == pending.database
            assert s.scope != pending.scope and pilot.archive().scope == s.scope
            with pytest.raises(Conflict):
                pilot.apply(pending)
            assert pilot.read() == s
            pending = intent(pilot, "subscribe", team="B", channel="email")
            assert pilot.apply(pending).follow.actions


@pytest.mark.parametrize("name", ["resources", "limits"])
def test_resource_check_has_a_closed_input_and_no_persistent_side_effect(tmp_path, name):
    resource = PATH + "/" + name
    with TestClient(build_api(tmp_path / "remote", TOKEN), headers=AUTH) as remote:
        assert remote.post(resource, json={}).status_code == 403
    with TestClient(build_api(tmp_path / "desktop", TOKEN, desktop=True), headers=AUTH) as client:
        assert client.post(resource, json={}).status_code == 403
        client.headers["X-Stock-Database"] = client.get("/v1/health").json()["database"]
        before = client.get(PATH).json()
        archive = client.get(PATH + "/archive").json()
        assert client.get(resource).status_code == 405
        for field in ("code", "arguments", "action", "file", "team", "url", "network"):
            refusal = client.post(resource, json={field: "PRIVATE"})
            assert refusal.status_code == 422 and "PRIVATE" not in refusal.text
        receipt = client.post(resource, json={})
        assert receipt.status_code == 200
        result = receipt.json()
        if name == "limits":
            assert result["version"] == "B-IMPACT/1"
            assert result["state"] in {"verified", "incomplete"}
            assert result["revoked"] == (result["state"] == "verified")
            assert not any(tmp_path.rglob("synthetic-impact-limits*.sqlite"))
        else:
            assert result["mode"] == "builtins_only"
            assert result["externalRequests"] == result["spentFen"] == 0
            assert result["comparisonBefore"] == result["comparisonAfter"] == 45
            assert result["checks"] == ["code", "network", "write", "memory", "timeout"]
        assert client.get(PATH).json() == before
        assert client.get(PATH + "/archive").json() == archive
        assert client.get("/v1/research").json()["requests"] == 0


@pytest.mark.parametrize(
    ("name", "action"), [("resources", "pilot_resources"), ("limits", "impact_limits")]
)
def test_resource_check_respects_existing_job_slot_and_redacts_failure(
    tmp_path, monkeypatch, name, action
):
    import asyncio
    from threading import Event

    working, release = Event(), Event()

    async def hold(job):
        assert job == {"action": action}
        working.set()
        assert await asyncio.to_thread(release.wait, 10)
        raise RuntimeError("PRIVATE")

    monkeypatch.setattr("apps.server.api.compute", hold)
    resource = PATH + "/" + name
    with TestClient(build_api(tmp_path, TOKEN, desktop=True), headers=AUTH) as client:
        client.headers["X-Stock-Database"] = client.get("/v1/health").json()["database"]
        with ThreadPoolExecutor(max_workers=1) as pool:
            request = pool.submit(client.post, resource, json={})
            try:
                assert working.wait(5)
                for path in ("/resources", "/limits"):
                    assert client.post(PATH + path, json={}).status_code == 409
                assert client.get(PATH).json()["revision"] == 0
            finally:
                release.set()
            failure = request.result(timeout=5)
            assert failure.status_code == 503 and "PRIVATE" not in failure.text
            assert client.post(resource, json={}).status_code == 503


def test_first_subscription_freezes_the_paused_sample_and_candidate_prices(pilot, monkeypatch):
    follow(pilot, "phone", "email")
    send(pilot, "start")
    current = send(pilot, "confirm", channel="phone")
    before = pilot.read(current.revision)
    assert before.follow.delay and before.research.cloud.status == "paused"

    def reject_recalculation(*args, **kwargs):
        pytest.fail("a stored receipt must not be recalculated using today's tools or tape")

    monkeypatch.setattr(fixtures, "offsets", reject_recalculation)
    monkeypatch.setattr("services.research.pilot.run_pilot", reject_recalculation)
    assert pilot.read(current.revision) == before
    assert pilot.read() == current
    assert pilot.read(1).research == current.research
    with pilot.store.engine.connect() as db:
        assert db.exec_driver_sql("SELECT count(*) FROM pilot_studies").scalar_one() == 1


def test_restore_an_unused_v5_library_freezes_a_paused_receipt(tmp_path):
    source, archive, copy = (tmp_path / name for name in ("source", "archive", "copy"))
    with closing(Store(source, [])) as store:
        assert not Pilot(store).read().revision
        backup(source, archive)
    restore(archive, copy)
    with closing(Store(copy, [])) as store:
        restored = Pilot(store).read()
        assert restored.revision == 1 and restored.follow.restored
        assert restored.research.cloud.status == "paused"
        assert restored.research.cloud.requests == restored.follow.externalSends == 0
