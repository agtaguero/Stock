"""Closed, two-turn cloud wire exercise. No client, address, secret or model selection."""

import json
from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any, Literal

from packages.contracts.pilot_research import CloudProvider
from services.quant.pilot_study import SOURCE, Return
from services.research.model_protocol import ProbeError, as_object, parse_object

type Stage = Literal["tool", "verdict"]
type Payload = dict[str, Any]

MODELS = {
    "openai": "openai-synthetic-b1",
    "deepseek": "deepseek-synthetic-b1",
    "qwen": "qwen-synthetic-b1",
}
TOOL = "recheck_costs"
CALL_ID = "B-SIX-costs-1"
ARGUMENTS = {"sample": SOURCE}
DECLARATION = {
    "name": TOOL,
    "description": "只读复核虚构的六例成本及基准",
    "parameters": {
        "type": "object",
        "properties": {"sample": {"type": "string", "enum": [SOURCE]}},
        "required": ["sample"],
        "additionalProperties": False,
    },
}
RESULT_SCHEMA = {
    "name": "comparison",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "sample": {"type": "string"},
            "unit": {"type": "string"},
            "netBp": {"type": "integer"},
            "excessBp": {"type": "integer"},
            "verdict": {"type": "string", "enum": ["failed", "passed"]},
        },
        "required": ["sample", "unit", "netBp", "excessBp", "verdict"],
        "additionalProperties": False,
    },
}
PROMPT = (
    "仅核对合成样例 B-SIX/v1。调用 recheck_costs 后返回 JSON 对象，"
    "字段为 sample、unit、netBp、excessBp、verdict。净收益未严格超过基准时记 failed。"
)


def _tool(provider: CloudProvider, name: str) -> Payload:
    fn = {"name": name, "arguments": json.dumps(ARGUMENTS)}
    if provider == "openai":
        return {"type": "function_call", "call_id": CALL_ID, **fn}
    return {"type": "function", "id": CALL_ID, "function": fn}


def request(provider: CloudProvider, result: Return | None = None) -> Payload:
    """Rebuild the continuation from trusted numbers, never from unrestricted text."""
    model = MODELS[provider]
    user = {"role": "user", "content": PROMPT}
    if result is not None:
        output = json.dumps(
            {
                "sample": SOURCE,
                "unit": "bp",
                "grossBp": result.gross,
                "costBp": result.cost,
                "netBp": result.net,
                "benchmarkBp": result.benchmark,
            }
        )
    else:
        output = None
    if provider == "openai":
        body: Payload = {
            "model": model,
            "input": [user],
            "stream": False,
            "store": False,
            "max_output_tokens": 128,
        }
        if output is None:
            body["tools"] = [{"type": "function", **deepcopy(DECLARATION), "strict": True}]
            body["tool_choice"] = {"type": "function", "name": TOOL}
            body["parallel_tool_calls"] = False
        else:
            body["input"].extend(
                [
                    _tool(provider, TOOL),
                    {"type": "function_call_output", "call_id": CALL_ID, "output": output},
                ]
            )
            body["text"] = {"format": {"type": "json_schema", **deepcopy(RESULT_SCHEMA)}}
        return body
    body = {"model": model, "messages": [user], "stream": False, "max_tokens": 128}
    if provider == "deepseek":
        body["thinking"] = {"type": "disabled"}
    else:
        body["enable_thinking"] = False
    if output is None:
        body["tools"] = [{"type": "function", "function": deepcopy(DECLARATION)}]
        body["tool_choice"] = {"type": "function", "function": {"name": TOOL}}
    else:
        body["messages"].extend(
            [
                {"role": "assistant", "content": "", "tool_calls": [_tool(provider, TOOL)]},
                {"role": "tool", "tool_call_id": CALL_ID, "content": output},
            ]
        )
        body["response_format"] = (
            {"type": "json_object"}
            if provider == "deepseek"
            else {"type": "json_schema", "json_schema": deepcopy(RESULT_SCHEMA)}
        )
    return body


def fixture(provider: CloudProvider, stage: Stage, forbidden: bool = False) -> bytes:
    """Independent fixed replies. Actual calculations must agree before acceptance."""
    item = _tool(provider, "write_ledger" if forbidden else TOOL)
    final = json.dumps(
        {"sample": SOURCE, "unit": "bp", "netBp": 420, "excessBp": -80, "verdict": "failed"}
    )
    prompt, completion = (160, 40) if stage == "tool" else (220, 50)
    raw: Payload = {"model": MODELS[provider], "id": f"{provider}-{stage}-1"}
    if provider == "openai":
        content = {
            "type": "message",
            "status": "completed",
            "role": "assistant",
            "content": [{"type": "output_text", "text": final}],
        }
        raw.update(
            object="response",
            status="completed",
            output=[item if stage == "tool" else content],
            usage=dict(
                input_tokens=prompt, output_tokens=completion, total_tokens=prompt + completion
            ),
        )
    else:
        message = {"role": "assistant", "content": final}
        if stage == "tool":
            message = {"role": "assistant", "content": "", "tool_calls": [item]}
        raw.update(
            object="chat.completion",
            choices=[
                dict(
                    index=0,
                    finish_reason="tool_calls" if stage == "tool" else "stop",
                    message=message,
                )
            ],
            usage=dict(
                prompt_tokens=prompt, completion_tokens=completion, total_tokens=prompt + completion
            ),
        )
    return json.dumps(raw).encode()


@dataclass(frozen=True, slots=True)
class Packet:
    tokens: int
    payload: Payload = field(repr=False)


def _single(items: object) -> Payload:
    if not isinstance(items, list) or len(items) != 1:
        raise ProbeError("malformed")
    return as_object(items[0])


def _fields(payload: Payload, *accepted: str) -> None:
    # Only the fixed fixture subset is allowed. A later protocol revision must
    # explicitly review additional instructions, tools or charge-bearing fields.
    if payload.keys() - set(accepted):
        raise ProbeError("malformed")


def parse(provider: CloudProvider, stage: Stage, raw: bytes) -> Packet:
    """Bind envelope, operation, role and counters before interpreting evidence."""
    if provider not in MODELS or stage not in ("tool", "verdict") or type(raw) is not bytes:
        raise ProbeError("malformed")
    envelope = parse_object(raw)
    if (
        envelope.get("model") != MODELS[provider]
        or envelope.get("id") != f"{provider}-{stage}-1"
        or envelope.get("error") is not None
        or envelope.get("incomplete_details") is not None
        or envelope.get("truncated")
    ):
        raise ProbeError("mismatch")
    usage = as_object(envelope.get("usage"))
    common = ("id", "model", "object", "usage", "error", "incomplete_details", "truncated")
    if provider == "openai":
        _fields(envelope, *common, "status", "output")
        _fields(usage, "input_tokens", "output_tokens", "total_tokens")
        if envelope.get("object") != "response" or envelope.get("status") != "completed":
            raise ProbeError("incomplete")
        message = _single(envelope.get("output"))
        if stage == "verdict":
            _fields(message, "type", "status", "role", "content")
            if (
                message.get("type") != "message"
                or message.get("role") != "assistant"
                or message.get("status") != "completed"
            ):
                raise ProbeError("incomplete")
            item = _single(message.get("content"))
            _fields(item, "type", "text")
            if item.get("type") != "output_text":
                raise ProbeError("refusal")
            message = {"text": item.get("text")}
        incoming, outgoing = usage.get("input_tokens"), usage.get("output_tokens")
    else:
        _fields(envelope, *common, "choices")
        _fields(usage, "prompt_tokens", "completion_tokens", "total_tokens")
        choice = _single(envelope.get("choices"))
        _fields(choice, "index", "finish_reason", "message")
        message = as_object(choice.get("message"))
        _fields(message, "role", "content", "refusal", "tool_calls")
        if (
            envelope.get("object") != "chat.completion"
            or type(choice.get("index")) is not int
            or choice["index"] != 0
            or choice.get("finish_reason") != ("tool_calls" if stage == "tool" else "stop")
            or message.get("role") != "assistant"
            or message.get("refusal") is not None
        ):
            raise ProbeError("incomplete")
        if stage == "tool":
            if message.get("content") not in (None, ""):
                raise ProbeError("malformed")
            message = _single(message.get("tool_calls"))
        else:
            if message.get("tool_calls") is not None:
                raise ProbeError("tools")
            message = {"text": message.get("content")}
        incoming, outgoing = usage.get("prompt_tokens"), usage.get("completion_tokens")
    total = usage.get("total_tokens")
    if (
        type(incoming) is not int
        or not 0 < incoming <= 4096
        or type(outgoing) is not int
        or not 0 < outgoing <= 128
        or type(total) is not int
        or total != incoming + outgoing
    ):
        raise ProbeError("usage")
    return Packet(total, message)


def verify_tool(provider: CloudProvider, packet: Packet) -> None:
    # Strict canonical format for the fixture. Reject alternate tools, nested
    # arguments, unlisted fields and multiple calls before any computation.
    if packet.payload != _tool(provider, TOOL):
        raise ProbeError("tools")


def verify_verdict(packet: Packet, evidence: Return) -> None:
    text = packet.payload.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ProbeError("incomplete")
    try:
        claim = parse_object(text.encode("utf-8"))
    except UnicodeError:
        raise ProbeError("malformed") from None
    expected = {
        "sample": SOURCE,
        "unit": "bp",
        "netBp": evidence.net,
        "excessBp": evidence.excess,
        "verdict": "failed" if evidence.excess <= 0 else "passed",
    }
    if claim != expected or type(claim["netBp"]) is not int or type(claim["excessBp"]) is not int:
        raise ProbeError("mismatch")
