"""Exact byte boundaries, two independent provider turns and no tool call on partial data."""

import json
from dataclasses import replace

import pytest

from services.research.model_protocol import MAX_BYTES, ProbeError
from services.research.p2_tool_stream import StreamingRehearsal
from services.research.pilot_cloud import Blocked, Grant
from services.research.pilot_protocol import MODELS, Packet, fixture, parse
from tests.performance.p2_tool_stream import (
    CASES,
    OUT,
    PROVIDERS,
    receive,
    report,
    rows,
    send,
    start,
    verdict,
    wire,
)


def test_bundled_cases_preserve_pending_usage_and_do_not_turn_failure_into_a_win():
    recorded = json.loads(OUT.read_text())
    assert recorded == report()
    assert set(recorded) == set(PROVIDERS)
    for provider in recorded.values():
        assert tuple(provider) == CASES and len(provider) == 12
        for case, record in provider.items():
            unanswered = case in {"cut", "wrongIndex", "noUsage"}
            second = case in {"answerLost", "disagree", "duplicate", "complete"}
            assert record == dict(
                requests=1 + int(second),
                toolCalls=int(second or case == "quota"),
                usageTokens=0 if unanswered else 470 if second and case != "answerLost" else 200,
                pending=int(unanswered or case == "answerLost"),
                duplicateReceipts=2 if case == "duplicate" else 0,
                externalRequests=0,
                spentFen=0,
                localFallback=False,
                verified=case in {"duplicate", "complete"},
            )


def _sent(provider, stage):
    run = start(provider)
    if stage == "verdict":
        run.calculate(receive(run, "tool", wire(provider, rows(provider))))
        send(run, "verdict")
    return run


@pytest.mark.parametrize(
    ("provider", "size", "answer_size"),
    [("openai", 2211, 1506), ("deepseek", 1906, 1461), ("qwen", 1881, 1457)],
)
@pytest.mark.parametrize("stage", ["tool", "verdict"])
def test_every_prefix_is_incomplete_and_all_single_splits_agree(provider, size, answer_size, stage):
    raw = wire(provider, rows(provider)) if stage == "tool" else verdict(provider)
    assert len(raw) == (size if stage == "tool" else answer_size)
    expected = parse(provider, stage, fixture(provider, stage))
    for split in range(len(raw)):
        run = _sent(provider, stage)
        assert run.complete(stage, [raw[:split], raw[split:]]) == expected
        partial = _sent(provider, stage)
        with pytest.raises(ProbeError):
            partial.complete(stage, [raw[:split]])
        assert partial.stopped and partial.tickets[stage].receipt_id is None
        assert partial.tickets[stage].tokens == 0 and not partial.adopted
        assert partial.tools == (stage == "verdict")
    run = _sent(provider, stage)
    assert run.complete(stage, (raw[i : i + 1] for i in range(len(raw)))) == expected
    assert run.complete(stage, [raw]) is None and run.duplicates == 1


@pytest.mark.parametrize("provider", PROVIDERS)
def test_no_unreserved_reads_no_plain_replies_no_early_callback_no_retry(provider):
    run = StreamingRehearsal(Grant(provider, MODELS[provider]))

    def unused():
        pytest.fail("read an unrequested response")
        yield b""

    with pytest.raises(Blocked):
        run.complete("tool", unused())
    run.reserve("tool")
    with pytest.raises(Blocked):
        run.complete("tool", unused())
    assert run.dispatch("tool")
    with pytest.raises(Blocked):
        run.complete("verdict", unused())
    with pytest.raises(Blocked):
        run.settle("tool", fixture(provider, "tool"))
    with pytest.raises(Blocked):
        run.reserve("verdict")
    raw = wire(provider, rows(provider))

    def observed():
        yield raw
        ticket = run.tickets["tool"]
        assert ticket.receipt_id is None and run.tools == 0
        with pytest.raises(Blocked):
            run.calculate(parse(provider, "tool", fixture(provider, "tool")))

    call = run.complete("tool", observed())
    assert call and call.tokens == 200 and not run.dispatch("tool")
    for stage in ("tool", "verdict"):
        if stage == "verdict":
            run.calculate(call)
            with pytest.raises(Blocked):
                run.calculate(call)
            send(run, "verdict")
        body = json.loads(run.tickets[stage].body)
        assert body["stream"] is True and body["model"] == MODELS[provider]
        if provider == "openai":
            assert "stream_options" not in body and body["store"] is False
        else:
            assert body["stream_options"] == {"include_usage": True}
    assert run.tools == 1
    checked = receive(run, "verdict", verdict(provider))
    run.adopt(checked)
    with pytest.raises(Blocked):
        run.adopt(checked)
    assert run.adopted


@pytest.mark.parametrize("provider", PROVIDERS)
@pytest.mark.parametrize(
    "edit",
    [
        {"name": "unlisted"},
        {"args": '{"sample":"B-SIX/v1","sample":"B-SIX/v1"}'},
        {"args": '{"sample":"B-SIX/v1","extra":false}'},
        {"args": '{"sample":"B-SIX/v1"}\n{}'},
        {"args": '{"sample":"B-SIX/v1"'},
        {"args": '{"sample":["B-SIX/v1"]}'},
        {"args": '{"sample":"B-SIX/v1","price":NaN}'},
    ],
)
def test_unapproved_but_identifiable_calls_are_metered_and_never_run(provider, edit):
    run = start(provider)
    with pytest.raises(ProbeError, match="工具"):
        run.complete("tool", [wire(provider, rows(provider, **edit))])
    assert run.tools == 0 and run.tickets["tool"].tokens == 200
    assert run.stopped and "unlisted" not in repr(run.steps)
    with pytest.raises(Blocked):
        run.calculate(parse(provider, "tool", fixture(provider, "tool")))
    with pytest.raises(Blocked):
        run.reserve("verdict")


@pytest.mark.parametrize("provider", PROVIDERS)
def test_interrupted_then_late_only_accounts_and_detects_conflicting_receipt(provider):
    run = start(provider)
    raw = wire(provider, rows(provider))

    def lost():
        yield raw
        raise ConnectionError("untrusted")

    with pytest.raises(ProbeError) as err:
        run.complete("tool", lost())
    assert "untrusted" not in str(err.value)
    assert run.tickets["tool"].tokens == 0
    packet = receive(run, "tool", raw, repeat=True)
    assert packet == Packet(200, {}) and run.stopped and run.duplicates == 1
    with pytest.raises(Blocked):
        run.calculate(packet)
    with pytest.raises(Blocked):
        run.complete("tool", [wire(provider, rows(provider, name="different"))])
    assert run.conflict and run.tools == 0 and run.tickets["tool"].tokens == 200


@pytest.mark.parametrize("provider", PROVIDERS)
def test_cannot_reenable_revoked_permission_mid_call_or_rewrite_request(provider):
    run = start(provider)
    raw = wire(provider, rows(provider))

    def changed():
        yield raw[:10]
        run.grant = replace(run.original, credential=False)
        yield raw[10:22]
        run.grant = run.original
        yield raw[22:]

    assert run.complete("tool", changed()) == Packet(200, {})
    assert run.stopped and not run.tools
    run = start(provider)
    call = receive(run, "tool", raw)
    call.payload.clear()
    with pytest.raises(Blocked):
        run.calculate(call)
    assert not run.tools


@pytest.mark.parametrize("provider", PROVIDERS)
def test_trailing_event_duplicate_key_and_wrong_provider_fail_closed(provider):
    raw = wire(provider, rows(provider))
    other = next(p for p in PROVIDERS if p != provider)
    for corrupt in [
        wire(provider, rows(provider, args="x" * 1025)),
        wire(other, rows(other)),
        raw + raw,
        raw + b"data: [DONE]\n\n",
        raw + b"x",
        raw.replace(b'"id":', b'"id":"bad","id":', 1),
        raw.replace(b'"model":', b'"extra":'),
        b" " * (MAX_BYTES + 1),
        verdict(provider),
        b": \xff\n\n" + raw,
    ]:
        _reject(provider, corrupt)


def _reject(provider, raw):
    run = start(provider)
    with pytest.raises(ProbeError):
        run.complete("tool", [raw])
    assert run.stopped and not run.tools and not run.tickets["tool"].tokens


def test_responses_rejects_out_of_order_or_changed_index_delta_final_name_and_item():
    for i, patch in [
        (0, {"sequence_number": False}),
        (1, {"sequence_number": 2}),
        (2, {"output_index": False}),
        (3, {"item_id": "another"}),
        (3, {"delta": "\u0000"}),
        (4, {"output_index": 1}),
        (4, {"annotation": "x"}),
        (5, {"delta": None}),
        (6, {"arguments": "{}"}),
        (7, {"output_index": 0.0}),
        (8, {"type": "response.incomplete"}),
    ]:
        parts = rows("openai")
        parts[i].update(patch)
        _reject("openai", wire("openai", parts))
    for i in [2, 7, 8]:
        parts = rows("openai")
        item = parts[i]["item"] if i != 8 else parts[i]["response"]["output"][0]
        item["call_id"] = "unrelated"
        _reject("openai", wire("openai", parts))


@pytest.mark.parametrize("provider", ["deepseek", "qwen"])
def test_chat_rejects_concurrent_calls_extra_arguments_metadata_changes_and_wrong_terminal(
    provider,
):
    parts = rows(provider)
    header = parts[0]["choices"][0]["delta"]
    first = header.pop("tool_calls")
    header["content"] = ""
    parts.insert(
        1,
        dict(
            parts[0],
            choices=[
                dict(index=0, delta=dict(tool_calls=first), finish_reason=None, logprobs=None)
            ],
        ),
    )
    assert receive(start(provider), "tool", wire(provider, parts)).tokens == 200
    for edit in (
        lambda c, d, p: c.update(index=False),
        lambda c, d, p: c.update(id="other"),
        lambda c, d, p: c["function"].update(name="other"),
        lambda c, d, p: d["delta"]["tool_calls"].append(c),
        lambda c, d, p: d.update(index=1),
        lambda c, d, p: d["delta"].update(content="extra"),
        lambda c, d, p: p[3].update(created=1798765198),
        lambda c, d, p: p[2].update(system_fingerprint="other"),
        lambda c, d, p: p[4]["choices"][0].update(finish_reason="stop"),
        lambda c, d, p: p[1].update(usage=p[-1]["usage"]),
    ):
        parts = rows(provider)
        choice = parts[1]["choices"][0]
        edit(choice["delta"]["tool_calls"][0], choice, parts)
        _reject(provider, wire(provider, parts))
    run = start(provider)
    call = receive(run, "tool", wire(provider, rows(provider)))
    parts = rows(provider)
    for event in parts:
        event["created"] += 1
    with pytest.raises(Blocked):
        run.complete("tool", [wire(provider, parts)])
    assert run.conflict
    with pytest.raises(Blocked):
        run.calculate(call)
