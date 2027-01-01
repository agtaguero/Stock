"""Synthetic single-choice Chat Completions SSE. No network or credential path.

The original ChatRehearsal streams the verdict only. Both rehearsals share
identity, final-chunk, usage and cache checks for each streaming turn.
"""

import json
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from hashlib import sha256
from typing import Literal, override

from services.research.model_protocol import ProbeError, as_object, parse_object
from services.research.p2_meter import consistent_hits
from services.research.p2_stream import frames
from services.research.pilot_cloud import Blocked, Grant, Rehearsal
from services.research.pilot_protocol import MODELS, Packet, Stage, parse

type ChatProvider = Literal["deepseek", "qwen"]
_BASE = {"prompt_tokens", "completion_tokens", "total_tokens"}
_META = {"id", "model", "created", "object", "system_fingerprint", "choices", "usage"}
_DETAIL = {"prompt_cache_hit_tokens", "prompt_cache_miss_tokens", "prompt_tokens_details"}


def _check(ok: bool) -> None:
    if not ok:
        raise ProbeError("malformed")


def _usage(provider: ChatProvider, raw: object) -> dict:
    data = as_object(raw)
    if provider == "deepseek":
        _check(set(data) == _BASE | _DETAIL)
        cached, missed = data["prompt_cache_hit_tokens"], data["prompt_cache_miss_tokens"]
        _check(all(type(n) is int and n >= 0 for n in (cached, missed)))
        details = as_object(data["prompt_tokens_details"])
        _check(details.keys() == {"cached_tokens"} and type(details["cached_tokens"]) is int)
        _check(consistent_hits(cached, missed, details["cached_tokens"], data["prompt_tokens"]))
    else:
        _check(set(data) == _BASE)
    # Preserve the distinction between malformed stream metadata and a bad
    # usage total. parse() checks the base counters only after the final frame.
    return data


@dataclass(frozen=True, slots=True)
class Envelope:
    wire: bytes = field(repr=False)
    created: int
    fingerprint: str | None = field(repr=False)
    cached: int | None


def read_chat(
    provider: ChatProvider,
    stage: Stage,
    chunks: Iterable[bytes],
    project: Callable[[list[dict]], dict],
) -> Envelope:
    """Validate the entire transcript before interpreting text or tool fragments."""
    _check(type(provider) is str and provider in ("deepseek", "qwen"))
    stamp = None
    finish = "tool_calls" if stage == "tool" else "stop"
    deltas = []
    receipt = None
    done = stopped = False
    for n, (name, data) in enumerate(frames(chunks)):
        _check(not name and n < 512 and not done)
        if data == b"[DONE]":
            if not stopped or receipt is None:
                raise ProbeError("incomplete")
            done = True
            continue
        event = parse_object(data)
        _check(set(event) == _META and event["id"] == f"{provider}-{stage}-1")
        _check(event["model"] == MODELS[provider] and event["object"] == "chat.completion.chunk")
        created = event["created"]
        fingerprint = event["system_fingerprint"]
        _check(type(created) is int and 0 < created < 2**53)
        _check(fingerprint is None or (type(fingerprint) is str and 0 < len(fingerprint) <= 128))
        if fingerprint:
            fingerprint.encode("utf-8")
        if n == 0:
            stamp = (created, fingerprint)
        _check(stamp == (created, fingerprint))
        items = event["choices"]
        _check(type(items) is list)
        if stopped:
            # Qwen with include_usage=true has a single, separate usage-only chunk.
            _check(provider == "qwen" and not items and receipt is None)
            receipt = _usage(provider, event["usage"])
            continue
        _check(len(items) == 1)
        item = as_object(items[0])
        _check(item.keys() == {"index", "delta", "finish_reason", "logprobs"})
        _check(type(item["index"]) is int and item["index"] == 0 and item["logprobs"] is None)
        change = as_object(item["delta"])
        reason = item["finish_reason"]
        if reason is not None:
            if reason != finish or not deltas:
                raise ProbeError("incomplete")
            _check(change in ({}, {"content": ""}))
            if provider == "deepseek":
                # DeepSeek attaches usage to the last single-choice chunk.
                receipt = _usage(provider, event["usage"])
            else:
                _check(event["usage"] is None)
            stopped = True
            continue
        _check(event["usage"] is None)
        deltas.append(change)
    if not done or stamp is None or receipt is None:
        raise ProbeError("incomplete")
    # Only admitted fields are projected. Reuse integer bounds, sum checks and
    # the two-turn evidence validator from the non-streaming path.
    wire = json.dumps(
        dict(
            id=f"{provider}-{stage}-1",
            model=MODELS[provider],
            object="chat.completion",
            choices=[dict(index=0, finish_reason=finish, message=project(deltas))],
            usage={key: receipt[key] for key in _BASE},
        ),
        sort_keys=True,
        allow_nan=False,
    ).encode()
    parse(provider, stage, wire)
    return Envelope(wire, stamp[0], stamp[1], receipt.get("prompt_cache_hit_tokens"))


def _verdict(deltas: list[dict]) -> dict:
    for n, change in enumerate(deltas):
        if n == 0:
            _check(change.get("role") == "assistant" and set(change) == {"role", "content"})
        else:
            _check(set(change) == {"content"} and bool(change["content"]))
        _check(type(change["content"]) is str)
    text = "".join(change["content"] for change in deltas)
    if not text.strip():
        raise ProbeError("incomplete")
    _check(len(text.encode("utf-8")) <= 8192)
    return dict(role="assistant", content=text)


def normalize(provider: ChatProvider, chunks: Iterable[bytes]) -> Envelope:
    """Return a bounded completed wire envelope or a fixed error, never a partial claim."""
    try:
        return read_chat(provider, "verdict", chunks, _verdict)
    except ProbeError:
        raise
    except OSError:
        raise ProbeError("incomplete") from None
    except (UnicodeError, ValueError, RecursionError):
        raise ProbeError("malformed") from None


class ChatRehearsal(Rehearsal):
    def __init__(self, grant: Grant):
        if grant.provider not in ("deepseek", "qwen"):
            raise Blocked("此通道不采用聊天流协议")
        self.provider: ChatProvider = grant.provider
        self._metadata_id: bytes | None = None
        super().__init__(grant)

    @override
    def _body(self, stage: Stage) -> str:
        body = super()._body(stage)
        if stage == "tool":
            return body
        message = json.loads(body)
        message.update(stream=True, stream_options={"include_usage": True})
        return json.dumps(message, sort_keys=True, ensure_ascii=False)

    def complete(self, chunks: Iterable[bytes]) -> Packet | None:
        ticket = self.tickets.get("verdict")
        if ticket is None or not ticket.sent:
            raise Blocked("没有已登记的合成续问")
        try:
            answer = normalize(self.provider, chunks)
        except ProbeError:
            # Once interrupted, late receipts may reconcile usage only.
            self.stopped = True
            raise
        metadata_id = sha256(
            json.dumps([answer.created, answer.fingerprint, answer.cached]).encode()
        ).digest()
        if self._metadata_id is not None and self._metadata_id != metadata_id:
            self.conflict = True
            raise Blocked("同一次合成续问的回执冲突")
        packet = super().settle("verdict", answer.wire)
        self._metadata_id = metadata_id
        return packet

    @override
    def settle(self, stage: Stage, data: bytes) -> Packet | None:
        if stage != "tool":
            raise Blocked("本轮续问必须取得完整流式回执")
        return super().settle(stage, data)
