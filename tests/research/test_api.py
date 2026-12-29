"""Only use the stock service's authenticated test client with a temporary store."""

import secrets
from decimal import Decimal
from time import monotonic, sleep
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from apps.server.api import build_api
from services.research.estimate import WORK, estimate


def test_archived_budget_estimates():
    assert sum(w.count for w in WORK) == 2460
    assert [estimate(i) for i in range(5)] == [
        (0, Decimal("289.49")),
        (480, Decimal("153.46")),
        (762, Decimal("109.05")),
        (1131, Decimal("84.25")),
        (1749, Decimal("73.45")),
    ]
    assert estimate(3, Decimal("0.5"))[1] == Decimal("186.87")
    assert estimate(3, paid_alternative=True)[1] == Decimal("904.70")
    assert estimate(1, rates={})[1] is None
    with pytest.raises(ValueError):
        estimate(4, Decimal("1.01"))


ROOT = "/v1/research"
POST = ROOT + "/commands"


@pytest.fixture
def client(tmp_path):
    token = secrets.token_urlsafe(40)
    app = build_api(tmp_path, token, research_interval=0.025)
    with TestClient(
        app, headers={"Authorization": "Bearer " + token, "X-Stock-Window": str(uuid4())}
    ) as http:
        yield http


def start(client):
    snapshot = client.get(ROOT).json()
    return dict(
        database=snapshot["database"],
        location=snapshot["location"],
        revision=snapshot["plan"]["revision"],
        operation=str(uuid4()),
        action="start",
        options={"permissions": {"research": True}},
    )


def test_only_the_bound_offline_protocol_is_accessible(client):
    command = start(client)
    assert command["location"] == "server"
    for path in (ROOT, POST, ROOT + "/presence/open"):
        assert client.get(path, headers={"Authorization": "invalid"}).status_code == 401
    assert client.post(POST, json=command, headers={"X-Stock-Database": "other"}).status_code == 409
    assert client.post(POST, json=command, headers={"X-Stock-Window": ""}).status_code == 422
    assert (
        client.post(POST, json=command, headers={"Origin": "https://example.org"}).status_code
        == 401
    )
    for change in ({"location": "local"}, {"database": "a" * 32}, {"revision": 5}):
        assert client.post(POST, json=command | change).status_code == 409
    for change in (
        {"action": "dispatch"},
        {"action": "pause"},
        {"billing": True},
        {"operation": "bad"},
        {"permission": "pay"},
        {"options": {"permissions": {"research": "true"}}},
        {"options": {"permissions": {"research": True}, "budgetFen": 100}},
        {"options": {"permissions": {"research": True, "inject": "override"}}},
    ):
        assert client.post(POST, json=command | change).status_code == 422
    assert client.get(ROOT).json()["plan"]["revision"] == 0


@pytest.mark.parametrize("recipient", ["subscription", "api", "independent"])
def test_provider_selection_cannot_activate_live_requests(client, recipient):
    command = start(client)
    command["options"] = {
        "recipient": recipient,
        "permissions": {
            k: True
            for k in ("research", "send", "pay", "writeTools", "background", "trade", "search")
        },
        "budgetFen": 15000,
    }
    assert client.post(POST, json=command).status_code == 409
    saved = client.post(POST, json=command | {"action": "save", "operation": str(uuid4())}).json()
    assert not saved["plan"]["jobs"] and saved["requests"] == saved["expenseFen"] == 0
    health = client.get("/v1/health").json()
    assert health["research"] == "idle" and not health["trading"] and not health["ai"]


def test_lifespan_worker_and_command_receipts(client):
    command = start(client)
    started = client.post(POST, json=command)
    assert started.status_code == 200
    receipt = started.json()["receipt"]
    assert client.get(ROOT, params={"operation": command["operation"]}).json()["receipt"] == receipt
    assert client.get(ROOT, params={"operation": str(uuid4())}).json()["receipt"] is None
    assert client.get("/v1/health").json()["research"] == "foreground"
    assert client.post(ROOT + "/presence/open", json={}).status_code == 200
    assert client.post(ROOT + "/presence/closed", json={}).status_code == 200
    paused = client.get(ROOT).json()["plan"]
    assert paused["phase"] == "paused"
    repeat = client.post(POST, json=command).json()
    assert repeat["receipt"] == receipt and repeat["plan"] == paused
    assert (
        client.post(
            POST,
            json={
                "database": command["database"],
                "operation": str(uuid4()),
                "action": "resume",
                "revision": paused["revision"],
                "location": "server",
            },
        ).status_code
        == 200
    )
    until = monotonic() + 5
    while monotonic() < until:
        state = client.get(ROOT).json()
        if state["plan"]["phase"] == "completed":
            break
        sleep(0.02)
    assert state["plan"]["phase"] == "completed"
    assert state["plan"]["delivered"] == 4
    assert [j["report"]["revision"] for j in state["plan"]["jobs"]] == [1, 2]
    assert client.get(ROOT, params={"plan": 1}).json()["plan"] == state["plan"]
    assert client.get(ROOT, params={"plan": 2}).status_code == 409
    assert client.get("/v1/health").json()["research"] == "idle"
    assert client.post(POST, json=command).json()["plan"] == state["plan"]
