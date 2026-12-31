"""No account needed. Fail closed at the catalogue, grant, stream and adoption boundaries."""

import json
from dataclasses import asdict, replace
from pathlib import Path

import pytest

from packages.contracts.research import Permissions, ResearchOptions
from services.research.model_protocol import MAX_BYTES
from services.research.p2_stream import read_stream
from services.research.p2_subscription import (
    PIN,
    Access,
    body,
    consent_fixture,
    rehearse,
    visible_slugs,
)
from services.research.policy import FINANCIAL, Quota
from tests.performance.p2_subscription import CATALOGUE, events, exercise, failed, wire

RAW = wire(events())


def test_report_only_the_synthetic_completion():
    cases = exercise()
    assert len(cases) == 11
    assert {key for key, r in cases.items() if r.verified} == {"complete"}
    assert cases["complete"].accounted_tokens == 270
    assert cases["lateLimit"].status == "quota_limited"
    assert cases["lateUnknown"].status == "quota_unknown"
    assert cases["lostTerminal"].status == "interrupted"
    for key, r in cases.items():
        assert r.trades == r.external_requests == r.spent_fen == 0 and r.local_fallback is False
        assert r.attempts in (0, 1)
        if key in (
            "default",
            "identityOnly",
            "unapprovedVm",
            "versionMissing",
            "noWeeklyAllowance",
        ):
            assert r.attempts == 0 and r.status == "paused"
        if key in ("stopped", "expired"):
            assert r.status == "accounted_only" and r.accounted_tokens == 270


def test_catalogue_order_without_hidden_fallback_and_plan_specific_body():
    assert visible_slugs(CATALOGUE) == ("other-synthetic", PIN)
    request = body(consent_fixture(), CATALOGUE, 1)
    assert set(request) == {"model", "input", "instructions", "stream", "store"}
    assert request["model"] == PIN
    assert request["stream"] is True and request["store"] is False
    (user,) = request["input"]
    assert user["role"] == "user"
    assert json.loads(user["content"]) == {
        "sample": "B-SIX/v1",
        "grossBp": 560,
        "costBp": 140,
        "benchmarkBp": 500,
        "netBp": 420,
        "unit": "bp",
    }
    assert not any(
        s in json.dumps(request)
        for s in ("http", "token", "authorization", "backend-api", "key", "file", "secret")
    )


def _never():
    raise AssertionError("a blocked stream must not be consumed")
    yield b""


@pytest.mark.parametrize(
    "case",
    [
        "unknown",
        "workspace",
        "moved",
        "only_login",
        "depleted",
        "background",
        "capability",
        "version",
        "duplicate",
        "tools",
        "paid",
        "trade",
        "wrong_route",
        "plan_cost",
        "wrong_location",
        "late",
        "missing_usage",
        "malformed_quota",
        "materials",
        "withdrawn",
    ],
)
def test_permission_and_scope_failures_stop_before_consuming_any_data(case):
    grant = consent_fixture()
    first = grant.models[0]
    addition = {
        "unknown": dict(channel=replace(grant.channel, short=Quota(None, 0, 0))),
        "workspace": dict(workspace="other"),
        "moved": dict(approved_host="test-private-vm"),
        "only_login": dict(scopes=frozenset({"openid"})),
        "depleted": dict(channel=replace(grant.channel, weekly=Quota(10, 9, 1))),
        "background": dict(channel=replace(grant.channel, background=True)),
        "capability": dict(models=(replace(first, capabilities=frozenset({"evidence"})),)),
        "version": dict(models=(replace(first, version="new"),)),
        "duplicate": dict(models=(first, first)),
        "tools": dict(
            options=ResearchOptions(
                recipient="subscription",
                permissions=Permissions(research=True, send=True, writeTools=True),
            )
        ),
        "paid": dict(
            options=ResearchOptions(
                recipient="subscription",
                permissions=Permissions(research=True, send=True, pay=True),
                budgetFen=1,
            )
        ),
        "trade": dict(
            options=ResearchOptions(
                recipient="subscription",
                permissions=Permissions(research=True, send=True, trade=True),
            )
        ),
        "wrong_route": dict(
            options=ResearchOptions(
                recipient="api", permissions=Permissions(research=True, send=True)
            )
        ),
        "plan_cost": dict(within_plan_confirmed=False),
        "wrong_location": dict(channel=replace(grant.channel, location="server")),
        "late": dict(until=1),
        "missing_usage": dict(channel=replace(grant.channel, entitled=False)),
        "malformed_quota": dict(channel=replace(grant.channel, short=Quota(True, 0, 0))),
        "materials": dict(materials=grant.materials + (FINANCIAL,)),
        "withdrawn": dict(stopped=True),
    }[case]
    result = rehearse(replace(grant, **addition), CATALOGUE, _never())
    assert result.status == "paused" and result.attempts == 0


def test_vm_must_have_its_own_claim_and_unattended_approval():
    grant = consent_fixture()
    server = replace(
        grant,
        host="test-private-vm",
        approved_host="test-private-vm",
        channel=replace(grant.channel, location="server", background=True),
        options=ResearchOptions(
            recipient="subscription",
            permissions=Permissions(research=True, send=True, background=True),
        ),
    )
    denied = replace(server, models=(replace(server.models[0], unattended=False),))
    assert not rehearse(denied, CATALOGUE, _never()).attempts
    assert rehearse(server, CATALOGUE, [RAW]).verified
    assert rehearse(grant, CATALOGUE, [RAW], on_receipt=server).status == "accounted_only"


@pytest.mark.parametrize(
    "change", ["hidden", "missing", "duplicate", "duplicate_key", "invalid", "unnamed"]
)
def test_pinned_catalogue_change_does_not_substitute_another_visible_model(change):
    payload = json.loads(CATALOGUE)
    models = payload["models"]
    if change == "hidden":
        models[-1]["visibility"] = "hide"
    elif change == "missing":
        models.pop()
    elif change == "duplicate":
        models.append(models[-1])
    elif change == "unnamed":
        models[-1]["display_name"] = "   "
    encoded = json.dumps(payload).encode()
    if change == "duplicate_key":
        encoded = b'{"models":[],' + encoded[1:]
    elif change == "invalid":
        encoded = b"not a catalogue"
    assert rehearse(consent_fixture(), encoded, _never()).status == "paused"


def test_every_network_split_including_crlf_and_utf8_preserves_one_terminal():
    expected = read_stream([RAW])
    assert expected.status == "complete" and expected.packet is not None
    for split in range(len(RAW) + 1):
        assert read_stream([RAW[:split], RAW[split:]]) == expected
    assert read_stream([RAW.replace(b"\r\n", b"\n")]) == expected
    assert read_stream([wire(events()[:-1])]).status == "interrupted"
    assert read_stream([RAW[:-1]]).status == "interrupted"


@pytest.mark.parametrize(
    "damage",
    [
        "extra",
        "missing",
        "reordered",
        "duplicate",
        "bool_index",
        "wrong_id",
        "terminal_id",
        "part",
        "header",
        "delta",
        "terminal",
        "done",
        "typed_number",
        "tool",
        "usage",
        "blank",
        "oversize",
        "bad_utf8",
        "duplicate_key",
        "after",
        "foreign_item",
        "unpaired",
        "invalid_frame",
    ],
)
def test_no_partial_text_or_usage_can_be_adopted(damage):
    rows = events()
    terminal = rows[-1]["response"]
    if damage == "extra":
        rows[1]["unexpected"] = "private"
    elif damage == "missing":
        rows.pop(2)
    elif damage == "reordered":
        rows[2], rows[1] = rows[1], rows[2]
    elif damage == "duplicate":
        rows.insert(1, rows[1])
    elif damage == "bool_index":
        rows[1]["output_index"] = False
    elif damage == "wrong_id":
        rows[0]["response"]["id"] = "unknown"
    elif damage == "terminal_id":
        terminal["id"] = "another"
    elif damage == "part":
        rows[1]["content_index"] = 1
    elif damage == "delta":
        rows[1]["delta"] = "other"
    elif damage == "terminal":
        terminal["output"][0]["content"][0]["text"] = "inconsistent"
    elif damage == "done":
        rows[3]["text"] += "x"
    elif damage == "typed_number":
        rows[1]["sequence_number"] = True
    elif damage == "tool":
        terminal["output"].append({"type": "function_call", "name": "simulate"})
    elif damage == "usage":
        terminal["usage"]["total_tokens"] += 1
    elif damage == "blank":
        rows[1]["delta"] = ""
    elif damage == "foreign_item":
        rows[1]["item_id"] = "other"
    data = wire(rows)
    if damage == "header":
        data = data.replace(b"event: response.created", b"event: response.completed")
    elif damage == "oversize":
        data += b":" * MAX_BYTES
    elif damage == "bad_utf8":
        data = data.replace(b"delta", b"\xff")
    elif damage == "duplicate_key":
        data = data.replace(b"data: {", b'data: {"type":"error",', 1)
    elif damage == "after":
        data += wire(events())
    elif damage == "invalid_frame":
        data += b"bad\n\n"
    elif damage == "unpaired":
        data = data.replace(b'"delta": "', b'"delta": "\\udfff', 1)
    result = rehearse(consent_fixture(), CATALOGUE, [data])
    assert not result.verified and result.attempts == 1 and result.accounted_tokens is None


def test_forged_but_self_consistent_text_is_still_independently_checked():
    rows = events()
    terminal = rows[-1]["response"]["output"][0]["content"][0]
    changed = terminal["text"].replace("420", "421")
    terminal["text"] = rows[3]["text"] = changed
    rows[1]["delta"], rows[2]["delta"] = changed[:12], changed[12:]
    result = rehearse(consent_fixture(), CATALOGUE, [wire(rows)])
    assert result.status == "mismatch" and result.accounted_tokens == 270 and not result.verified


def test_distinguish_incomplete_failed_and_interrupted_from_completed():
    for code, expected in [
        ("subscription_sharing_usage_unavailable", "quota_unknown"),
        ("subscription_sharing_usage_limit_exceeded", "quota_limited"),
        ("subscription_sharing_user_not_eligible", "not_entitled"),
        ("other_untrusted_detail", "failed"),
    ]:
        failure = read_stream([wire(failed(code))])
        assert failure.status == expected and failure.packet is None
        error = read_stream([wire([dict(type="error", code=code, sequence_number=0)])])
        assert error == failure and code not in str(error)
    rows = events()
    rows[-1]["type"] = "response.incomplete"
    rows[-1]["response"]["status"] = "incomplete"
    incomplete = read_stream([wire(rows)])
    assert incomplete.status == "incomplete" and incomplete.packet is None

    def disconnected():
        yield wire(rows[:3])
        raise ConnectionError("untrusted")

    assert read_stream(disconnected()).status == "interrupted"
    assert rehearse(Access(), CATALOGUE, _never()).attempts == 0


def test_replay_currently_published_protocol_scenarios():
    stored = Path(__file__).resolve().parents[2] / "docs/evidence/p2/subscription.json"
    result = {key: asdict(report) for key, report in exercise().items()}
    assert json.dumps(result, indent=2) + "\n" == stored.read_text(encoding="utf-8")
