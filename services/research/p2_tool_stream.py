"""Two-turn synthetic streams. No client, model credentials or dynamic tool dispatch."""

import json
from collections.abc import Iterable, Iterator
from hashlib import sha256
from typing import override

from packages.contracts.pilot_research import CloudProvider
from services.research.model_protocol import ProbeError, as_object, parse_object
from services.research.p2_chat import normalize, read_chat
from services.research.p2_stream import read_stream, response_events
from services.research.pilot_cloud import Blocked, Grant, Rehearsal
from services.research.pilot_protocol import (
    ARGUMENTS,
    MODELS,
    Packet,
    Stage,
    verify_tool,
    verify_verdict,
)

ITEM = "fc_synthetic_1"
_FRAME = {"type", "sequence_number"}
_HEADER = {"id": "openai-tool-1", "model": MODELS["openai"], "object": "response"}


def _require(ok: bool) -> None:
    if not ok:
        raise ProbeError("malformed")


def _part(text: object, *, limit: int = 1024) -> str:
    if type(text) is not str or not 0 < len(text.encode("utf-8")) <= limit:
        raise ProbeError("malformed")
    return text


def _arguments(raw: str) -> str:
    """Canonicalize only the exact allowlist. Preserve other values for refusal after metering."""
    _part(raw)
    try:
        fields = parse_object(raw.encode("utf-8"))
    except ProbeError:
        return raw
    return json.dumps(ARGUMENTS) if fields == ARGUMENTS else raw


def _chat_tool(deltas: list[dict]) -> dict:
    # A separate role-only opening is allowed. Never concatenate different calls.
    if deltas[0] in ({"role": "assistant"}, {"role": "assistant", "content": ""}):
        deltas = deltas[1:]
    else:
        _require(deltas[0].get("role") == "assistant")
        _require(deltas[0].get("content") in ("", None))
        deltas = [{k: v for k, v in deltas[0].items() if k not in ("role", "content")}, *deltas[1:]]
    _require(bool(deltas))
    identifier = name = arguments = ""
    for index, delta in enumerate(deltas):
        _require(delta.keys() == {"tool_calls"})
        calls = delta["tool_calls"]
        _require(type(calls) is list and len(calls) == 1)
        call = as_object(calls[0])
        _require(type(call.get("index")) is int and call["index"] == 0)
        function = as_object(call.get("function"))
        if index == 0:
            _require(call.keys() == {"index", "id", "type", "function"})
            _require(call["type"] == "function" and function.keys() == {"arguments", "name"})
            identifier = _part(call["id"], limit=128)
            name = _part(function["name"], limit=128)
            if function["arguments"] == "":
                continue
        else:
            _require(call.keys() == {"index", "function"} and function.keys() == {"arguments"})
        arguments = _part(arguments + _part(function["arguments"]))
    tool = dict(
        type="function", id=identifier, function=dict(name=name, arguments=_arguments(arguments))
    )
    return dict(role="assistant", content="", tool_calls=[tool])


def _next(events: Iterator[dict], kind: str, *fields: str) -> dict:
    event = next(events, None)
    if event is None:
        raise ProbeError("incomplete")
    _require(event.get("type") == f"response.{kind}")
    _require(event.keys() == _FRAME.union(fields))
    if "output_index" in fields:
        _require(type(event["output_index"]) is int and event["output_index"] == 0)
    return event


def _responses_tool(chunks: Iterable[bytes]) -> bytes:
    events = response_events(chunks)
    for status in ("created", "in_progress"):
        _require(
            _next(events, status, "response")["response"] == dict(_HEADER, status="in_progress")
        )
    opened = as_object(_next(events, "output_item.added", "output_index", "item")["item"])
    _require(opened.keys() == {"type", "id", "name", "call_id", "arguments"})
    _require(
        opened["type"] == "function_call" and opened["id"] == ITEM and opened["arguments"] == ""
    )
    _part(opened["call_id"], limit=128)
    _part(opened["name"], limit=128)
    arguments = ""
    for event in events:
        _require(type(event.get("output_index")) is int and event["output_index"] == 0)
        _require(event.get("item_id") == ITEM)
        if event["type"] == "response.function_call_arguments.done":
            _require(event.keys() == _FRAME | {"item_id", "output_index", "arguments"})
            _require(bool(arguments) and event["arguments"] == arguments)
            break
        _require(event["type"] == "response.function_call_arguments.delta")
        _require(event.keys() == _FRAME | {"item_id", "output_index", "delta"})
        arguments = _part(arguments + _part(event["delta"]))
    else:
        raise ProbeError("incomplete")
    closed = {**opened, "arguments": arguments}
    _require(_next(events, "output_item.done", "output_index", "item")["item"] == closed)
    final = as_object(_next(events, "completed", "response")["response"])
    _require(next(events, None) is None)
    _require(final.keys() == _HEADER.keys() | {"output", "usage", "status"})
    _require(final["output"] == [closed])
    # Project only after both closures and the final item agree byte for byte.
    del closed["id"]
    closed["arguments"] = _arguments(arguments)
    return json.dumps({**final, "output": [closed]}, sort_keys=True, allow_nan=False).encode()


def stream_receipt(
    provider: CloudProvider, stage: Stage, chunks: Iterable[bytes]
) -> tuple[bytes, bytes]:
    if provider == "openai":
        if stage == "tool":
            return _responses_tool(chunks), b""
        verdict = read_stream(chunks)
        if verdict.status != "complete" or verdict.wire is None:
            raise ProbeError("incomplete")
        return verdict.wire, b""
    answer = (
        read_chat(provider, stage, chunks, _chat_tool)
        if stage == "tool"
        else normalize(provider, chunks)
    )
    stamp = sha256(
        json.dumps([answer.created, answer.fingerprint, answer.cached]).encode()
    ).digest()
    return answer.wire, stamp


def stream_body(provider: CloudProvider, body: dict) -> str:
    """Use the same closed protocol for a transient and a durable rehearsal."""
    payload = {**body, "stream": True}
    if provider != "openai":
        payload["stream_options"] = {"include_usage": True}
    return json.dumps(payload, sort_keys=True, ensure_ascii=False)


class StreamingRehearsal(Rehearsal):
    """Use the original single-use grants, metering and independent six-case calculation."""

    def __init__(self, grant: Grant):
        super().__init__(grant)
        self._metadata: dict[Stage, bytes] = {}

    @override
    def _body(self, stage: Stage) -> str:
        return stream_body(self.original.provider, json.loads(super()._body(stage)))

    @override
    def settle(self, stage: Stage, data: bytes) -> Packet | None:
        raise Blocked("本轮两次申请均需完整的流式回执。")

    def _guard(self, stage: Stage, chunks: Iterable[bytes]) -> Iterator[bytes]:
        for part in chunks:
            if not self.stopped:
                try:
                    self.check(stage)
                except Blocked:
                    self.stopped = True
            yield part

    def complete(self, stage: Stage, chunks: Iterable[bytes]) -> Packet | None:
        ticket = self.tickets.get(stage)
        if ticket is None or not ticket.sent:
            raise Blocked("当前申请没有发送记录。")
        try:
            wire, stamp = stream_receipt(self.original.provider, stage, self._guard(stage, chunks))
            if stage in self._metadata and self._metadata[stage] != stamp:
                self.conflict = True
                raise Blocked("同一阶段的流式回执来源或用量冲突。")
            packet = super().settle(stage, wire)
            self._metadata[stage] = stamp
            if packet is None or not packet.payload:
                return packet
            if stage == "tool":
                verify_tool(self.original.provider, packet)
            elif self.result is not None:
                verify_verdict(packet, self.result)
            else:
                raise Blocked("缺少本轮复算结果。")
            return packet
        except (Blocked, ProbeError):
            self.stopped = True
            raise
        except OSError:
            self.stopped = True
            raise ProbeError("incomplete") from None
        except (ValueError, UnicodeError, RecursionError):
            self.stopped = True
            raise ProbeError("malformed") from None
