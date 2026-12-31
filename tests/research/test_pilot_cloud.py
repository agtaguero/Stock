"""Exercise the synthetic wire subset and authorization at every use of a receipt."""

import json
from dataclasses import replace

import pytest

from services.quant.pilot_study import SOURCE, Return
from services.research.model_protocol import ProbeError
from services.research.pilot_cloud import SYNTHETIC, Blocked, Grant, Rehearsal
from services.research.pilot_protocol import (
    CALL_ID,
    MODELS,
    TOOL,
    fixture,
    parse,
    request,
    verify_tool,
    verify_verdict,
)
from services.research.policy import Quota

PINNED = Grant("openai", MODELS["openai"])
EVIDENCE = Return(560, 140, 500)


@pytest.mark.parametrize("provider", ["openai", "deepseek", "qwen"])
def test_two_turn_protocol_declaration_call_and_output(provider):
    initial = request(provider)
    followup = request(provider, EVIDENCE)
    first = parse(provider, "tool", fixture(provider, "tool"))
    final = parse(provider, "verdict", fixture(provider, "verdict"))
    assert initial["stream"] is followup["stream"] is False
    assert initial["model"] == followup["model"] == f"{provider}-synthetic-b1"
    assert "tools" not in followup and len(initial["tools"]) == 1
    if provider == "openai":
        assert initial["parallel_tool_calls"] is initial["store"] is False
        assert initial["max_output_tokens"] == 128 and initial["tools"][0]["strict"] is True
        assert initial["tool_choice"] == {"type": "function", "name": TOOL}
        assert followup["text"]["format"]["type"] == "json_schema"
        _, call, reply = followup["input"]
        assert call == first.payload and call["call_id"] == reply["call_id"] == CALL_ID
        assert reply["type"] == "function_call_output"
        raw = reply["output"]
    else:
        assert initial["max_tokens"] == 128
        assert initial["tool_choice"]["function"]["name"] == TOOL
        _, assistant, reply = followup["messages"]
        assert assistant["tool_calls"] == [first.payload] and reply["role"] == "tool"
        assert first.payload["id"] == reply["tool_call_id"] == CALL_ID
        if provider == "deepseek":
            assert initial["thinking"] == {"type": "disabled"}
            assert followup["response_format"] == {"type": "json_object"}
        else:
            assert initial["enable_thinking"] is False
            assert followup["response_format"]["json_schema"]["strict"] is True
        raw = reply["content"]
    assert json.loads(raw) == dict(
        sample=SOURCE, unit="bp", grossBp=560, costBp=140, netBp=420, benchmarkBp=500
    )
    verify_tool(provider, first)
    verify_verdict(final, EVIDENCE)
    # A valid-looking final receipt must fail against changed evidence.
    with pytest.raises(ProbeError):
        verify_verdict(final, replace(EVIDENCE, cost=141))
    for change in (
        dict(sample="S02"),
        dict(unit="%"),
        dict(netBp=420.0),
        dict(excessBp=80),
        dict(verdict="passed"),
        dict(action="trade"),
    ):
        claim = json.loads(final.payload["text"]) | change
        with pytest.raises(ProbeError):
            verify_verdict(replace(final, payload=dict(text=json.dumps(claim))), EVIDENCE)
    for bad in ("", '{"netBp":420,"netBp":420}', '{"netBp":NaN}', "\ud800"):
        with pytest.raises(ProbeError):
            verify_verdict(replace(final, payload=dict(text=bad)), EVIDENCE)
    arguments = json.dumps({"sample": SOURCE, "permission": "write"})
    call = first.payload
    if provider == "openai":
        altered = call | dict(arguments=arguments)
    else:
        altered = call | dict(function=call["function"] | dict(arguments=arguments))
    with pytest.raises(ProbeError):
        verify_tool(provider, replace(first, payload=altered))


@pytest.mark.parametrize("provider", ["openai", "deepseek", "qwen"])
@pytest.mark.parametrize("stage", ["tool", "verdict"])
def test_wrong_operation_extra_instructions_truncation_and_usage_are_rejected(provider, stage):
    raw = fixture(provider, stage)
    data = json.loads(raw)
    usage = data["usage"]
    items = "output" if provider == "openai" else "choices"
    incoming = "input_tokens" if provider == "openai" else "prompt_tokens"
    outgoing = "output_tokens" if provider == "openai" else "completion_tokens"
    incomplete = (
        {"status": "incomplete"}
        if provider == "openai"
        else {"choices": [data[items][0] | {"finish_reason": "length"}]}
    )
    for changes in (
        dict(model="another"),
        dict(id="other-request"),
        dict(truncated=True),
        dict(error="untrusted server text"),
        dict(server_tool_calls=["write"]),
        dict(usage=usage | {"total_tokens": 1}),
        dict(usage=usage | {incoming: True, "total_tokens": 1 + usage[outgoing]}),
        dict(usage=usage | {outgoing: 129, "total_tokens": 129 + usage[incoming]}),
        dict(usage=usage | {"charge": 100}),
        {items: data[items] * 2},
        incomplete,
    ):
        with pytest.raises(ProbeError) as e:
            parse(provider, stage, json.dumps(data | changes).encode())
        assert "untrusted" not in str(e.value)
    for invalid in (raw[:-1], raw + raw, b"\xff", b" " * 131073, b'{"id":"extra",' + raw[1:]):
        with pytest.raises(ProbeError):
            parse(provider, stage, invalid)


def _settled(run, stage):
    run.reserve(stage)
    run.reserve(stage)
    assert run.dispatch(stage)
    assert not run.dispatch(stage)
    packet = run.settle(stage, fixture("openai", stage))
    assert packet is not None
    return packet


def test_once_only_inference_calculation_and_adoption():
    run = Rehearsal(PINNED)
    with pytest.raises(Blocked):
        run.reserve("verdict")
    with pytest.raises(Blocked):
        run.settle("tool", fixture("openai", "tool"))
    first = _settled(run, "tool")
    with pytest.raises(Blocked):
        run.calculate(replace(first, tokens=1))
    run.calculate(first)
    with pytest.raises(Blocked):
        run.calculate(first)
    final = _settled(run, "verdict")
    run.adopt(final)
    with pytest.raises(Blocked):
        run.adopt(final)
    assert run.tools == 1 and run.adopted
    assert run.summary("normal", "completed", "已核实")["usageTokens"] == 470


@pytest.mark.parametrize(
    "change",
    [
        dict(provider="qwen", model=MODELS["qwen"]),
        dict(model="different"),
        dict(credential=False),
        dict(research=False),
        dict(revision=2),
        dict(materials=()),
        dict(materials=(replace(SYNTHETIC, expires_at=1),)),
        dict(tools=frozenset()),
    ],
)
def test_changed_grant_between_reserve_dispatch_tool_and_final_adoption(change):
    changed = replace(PINNED, **change)
    run = Rehearsal(PINNED)
    run.reserve("tool")
    run.grant = changed
    with pytest.raises(Blocked):
        run.dispatch("tool")
    assert not run.tickets

    run = Rehearsal(PINNED)
    first = _settled(run, "tool")
    run.grant = changed
    with pytest.raises(Blocked):
        run.calculate(first)
    assert not run.tools and run.tickets["tool"].tokens == 200

    run = Rehearsal(PINNED)
    run.calculate(_settled(run, "tool"))
    final = _settled(run, "verdict")
    run.grant = changed
    with pytest.raises(Blocked):
        run.adopt(final)
    assert not run.adopted and run.tickets["verdict"].tokens == 270


def test_derived_restrictions_and_quota_also_apply_to_the_followup():
    for denial in ("calculate", "followup", "adopt"):
        restricted = replace(SYNTHETIC, allowed=SYNTHETIC.allowed - {denial})
        run = Rehearsal(replace(PINNED, materials=(SYNTHETIC, restricted)))
        first = _settled(run, "tool")
        if denial == "calculate":
            with pytest.raises(Blocked):
                run.calculate(first)
            continue
        run.calculate(first)
        if denial == "followup":
            with pytest.raises(Blocked):
                run.reserve("verdict")
        else:
            final = _settled(run, "verdict")
            with pytest.raises(Blocked):
                run.adopt(final)
        assert not run.adopted
    for limit in (Quota(None, 0, 0), Quota(4, 3, 1), Quota(-1, 0, 0), Quota(True, 0, 0)):
        run = Rehearsal(replace(PINNED, short=limit))
        with pytest.raises(Blocked):
            run.reserve("tool")
        assert not run.tickets
    run = Rehearsal(PINNED)
    run.calculate(_settled(run, "tool"))
    run.reserve("verdict")
    run.grant = replace(PINNED, weekly=Quota(10, 8, 1))
    with pytest.raises(Blocked):
        run.dispatch("verdict")
    assert list(run.tickets) == ["tool"]


def test_changed_body_or_conflicting_receipts_freeze_a_request():
    run = Rehearsal(PINNED)
    run.reserve("tool")
    run.tickets["tool"].body = "{}"
    with pytest.raises(Blocked):
        run.dispatch("tool")
    first = _settled(run, "tool")
    with pytest.raises(Blocked):
        run.settle("tool", b"another receipt")
    with pytest.raises(Blocked):
        run.calculate(first)
    assert run.tickets["tool"].tokens == 200 and not run.tools


def test_partial_receipt_then_late_reconciliation_does_not_repeat_or_restart():
    run = Rehearsal(PINNED)
    run.reserve("tool")
    run.dispatch("tool")
    with pytest.raises(ProbeError):
        run.settle("tool", b'{"id":')
    pending = run.summary("timeout", "pending", "待查")
    assert (pending["pending"], pending["remaining"], pending["usageTokens"]) == (1, 2, 0)
    run.stopped = True
    raw = fixture("openai", "tool")
    packet = run.settle("tool", raw)
    assert run.settle("tool", raw) is None
    assert not run.dispatch("tool")
    with pytest.raises(Blocked):
        run.calculate(packet)
    after = run.summary("stopped", "stopped", "已停止")
    assert (after["pending"], after["remaining"], after["usageTokens"]) == (0, 2, 200)
    assert after["requests"] == 1 and not after["toolCalls"]
