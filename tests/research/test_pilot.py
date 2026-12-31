"""Integration of a read-only archive and a separate cloud-protocol rehearsal."""

import json
from dataclasses import replace
from datetime import timedelta

import pytest
from pydantic import ValidationError

from packages.contracts.pilot_research import PilotResearch
from services.quant.pilot_study import CUTOFF
from services.research.pilot import run_pilot
from services.research.pilot_teams import T1, Board, Seat

PROVIDERS = ("openai", "deepseek", "qwen")


@pytest.mark.parametrize("provider", PROVIDERS)
@pytest.mark.parametrize(
    "scenario,status,requests,tools,usage,remaining,unconfirmed,repeated",
    [
        ("normal", "completed", 2, 1, 470, 1, 0, 0),
        ("no_key", "paused", 0, 0, 0, 3, 0, 0),
        ("quota", "paused", 0, 0, 0, 0, 0, 0),
        ("tool_denied", "paused", 1, 0, 200, 2, 0, 0),
        ("stopped", "stopped", 1, 0, 200, 2, 0, 0),
        ("revoked", "revoked", 0, 0, 0, 3, 0, 0),
        ("duplicate", "completed", 2, 1, 470, 1, 0, 2),
        ("timeout", "pending", 1, 0, 0, 2, 1, 0),
    ],
)
def test_all_routes_are_synthetic_and_leave_history_unchanged(
    provider,
    scenario,
    status,
    requests,
    tools,
    usage,
    remaining,
    unconfirmed,
    repeated,
    monkeypatch,
):
    def fail(*args, **kwargs):
        pytest.fail("the B pilot cannot perform I/O with a model or account")

    monkeypatch.setattr("socket.create_connection", fail)
    monkeypatch.setattr("socket.socket.connect", fail)
    monkeypatch.setattr("subprocess.Popen", fail)
    monkeypatch.setattr("services.research.model_probe.probe_local", fail)
    for key in ("OPENAI_API_KEY", "DEEPSEEK_API_KEY", "DASHSCOPE_API_KEY"):
        monkeypatch.setenv(key, "synthetic-decoy")
    data = run_pilot(provider, scenario)
    assert data == run_pilot(provider, scenario)
    result = PilotResearch.model_validate(data)
    assert result.model_dump(mode="json") == data
    assert "synthetic-decoy" not in json.dumps(data)
    cloud = result.cloud
    assert (cloud.provider, cloud.scenario, cloud.status) == (provider, scenario, status)
    assert (cloud.requests, cloud.toolCalls, cloud.usageTokens) == (requests, tools, usage)
    assert (cloud.remaining, cloud.pending, cloud.duplicateReceipts) == (
        remaining,
        unconfirmed,
        repeated,
    )
    assert cloud.allowance == cloud.remaining + cloud.requests
    assert cloud.externalRequests == cloud.spentFen == 0 and cloud.localFallback is False
    assert result.study.orderCount == 0 and result.study.verified
    assert result.study.excessBp == -80 and result.study.status == "failed"
    assert [t.status for t in result.teams] == ["sealed", "sealed", "sealed", "reproduced"]
    assert result.teams[2].provider == "deepseek"
    assert result.isolation.model_dump() == dict(
        cIndependent=True,
        dReproduced=True,
        privateReadBlocked=True,
        reuseBlocked=True,
        holdoutReads=1,
        disclosureAt="2026-12-28T16:48:00+08:00",
    )


def test_replay_never_accepts_a_local_provider_free_form_input_or_credentials():
    for provider in ("ollama", "llamacpp", "", "subscription"):
        with pytest.raises(ValueError):
            run_pilot(provider)
    with pytest.raises(ValueError):
        run_pilot("openai", "arbitrary")
    with pytest.raises(TypeError):
        run_pilot("openai", "normal", key="forbidden")
    data = run_pilot()
    data["cloud"]["credential"] = "forbidden"
    with pytest.raises(ValidationError):
        PilotResearch.model_validate(data)


def test_sealed_opinions_stay_private_until_t1_and_absence_is_not_a_decision():
    a, b, c = Seat("A", "1", "openai"), Seat("B", "1", "openai"), Seat("C", "1", "qwen")
    board = Board((a, b, c))
    board.challenge(a, "private")
    board.challenge(b, "independent")
    board.seal(a, "观察")
    board.advance(T1 - timedelta(microseconds=1))
    with pytest.raises(PermissionError):
        board.publish()
    for purpose in ("notes", "search", "cache", "export"):
        assert board.read(a, "A", purpose) == "private"
        with pytest.raises(PermissionError):
            board.read(b, "A", purpose)
        with pytest.raises(PermissionError):
            board.read(replace(a), "A", purpose)
    with pytest.raises(ValueError):
        board.seal(a, "改写")
    board.transfer(b, "A", "A 队缺少经营现金流证据")
    assert not board.interventions(a) and not board.interventions(c)
    with pytest.raises(PermissionError):
        board.interventions(replace(b))
    (event,) = board.interventions(b)
    assert (event.source, event.recipient, event.at, event.until) == (
        "A",
        "B",
        T1 - timedelta(microseconds=1),
        T1,
    )
    assert not board.independent(b) and board.independent(a)
    board.advance(T1)
    public = board.publish()
    assert public["A"].decision == "观察"
    assert public["B"] is None and public["C"] is None
    with pytest.raises(PermissionError):
        board.seal(b, "补交")
    with pytest.raises(ValueError):
        board.transfer(c, "A", "不能改写截止前的意见")
    with pytest.raises(ValueError):
        board.advance(CUTOFF)
    public.clear()
    assert len(board.publish()) == 3
    with pytest.raises(PermissionError):
        board.read(c, "A", "export")


def test_non_gpt_lead_does_not_need_a_gpt_seat_and_d_cannot_sign_targets():
    with pytest.raises(ValueError):
        Seat("C", "1", "openai")
    c = Seat("C", "1", "deepseek")
    board = Board((c,))
    with pytest.raises(PermissionError):
        board.seal(c, "无反证")
    board.challenge(c, "量价覆盖不足")
    board.seal(c, "观察")
    board.advance(T1)
    assert board.publish()["C"].decision == "观察"
    d = Seat("D", "1", "openai")
    lab = Board((d,))
    lab.challenge(d, "复核")
    with pytest.raises(PermissionError):
        lab.seal(d, "签署目标")


@pytest.mark.parametrize(
    "path,value",
    [
        (("cloud", "externalRequests"), False),
        (("cloud", "localFallback"), 0),
        (("cloud", "spentFen"), 0.0),
        (("cloud", "remaining"), 3),
        (("cloud", "usageTokens"), 0),
        (("study", "orderCount"), False),
        (("study", "orderCount"), 1),
        (("study", "samples", 0, "exitFen"), 5451),
        (("study", "samples", 1, "volumeShares"), 23999),
        (("study", "samples", 2, "id"), "S01"),
        (("study", "sensitivity", 0, "excessBp"), 999),
        (("study", "verified"), False),
        (("study", "lineage"), []),
        (("teams", 2, "provider"), "openai"),
        (("isolation", "holdoutReads"), 2),
    ],
)
def test_contract_rejects_mislabeled_usage_and_inconsistent_claims(path, value):
    document = run_pilot()
    parent = document
    for key in path[:-1]:
        parent = parent[key]
    parent[path[-1]] = value
    with pytest.raises(ValidationError):
        PilotResearch.model_validate(document)


@pytest.mark.parametrize("stage", ["tool", "verdict"])
def test_incomplete_model_output_stays_accounted_without_claiming_a_decision(monkeypatch, stage):
    from services.research import pilot_cloud

    fixture = pilot_cloud.fixture

    def partial(provider, turn, forbidden):
        data = fixture(provider, turn, forbidden)
        return data[:-1] if turn == stage else data

    monkeypatch.setattr(pilot_cloud, "fixture", partial)
    result = PilotResearch.model_validate(run_pilot())
    assert result.cloud.status == "paused" and result.cloud.pending == 1
    assert result.cloud.usageTokens == (0 if stage == "tool" else 200)
    assert result.study.orderCount == 0


def test_tool_reproduction_can_only_follow_a_successful_historical_disclosure(monkeypatch):
    from services.research import pilot, pilot_cloud

    events = []
    release = pilot.historical_study
    recalculate = pilot_cloud.replicate

    def released():
        result = release()
        events.append("released")
        return result

    def reproduced(windows):
        events.append("reproduced")
        return recalculate(windows)

    monkeypatch.setattr(pilot, "historical_study", released)
    monkeypatch.setattr(pilot_cloud, "replicate", reproduced)
    with pytest.raises(ValueError):
        run_pilot("local")
    assert not events
    run_pilot()
    assert events == ["released", "reproduced"]
