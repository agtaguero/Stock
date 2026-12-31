"""Read a bounded synthetic Responses SSE transcript. This module has no network client.

Only the one-message, one-part text subset exercised here is supported. No decision is
returned at the end of a text part. The typed terminal event must agree with every
preceding delta and the independently verified synthetic response.
"""

import json
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field

from .model_protocol import MAX_BYTES, ProbeError, as_object, parse_object
from .pilot_protocol import MODELS, Packet, parse

RID = "openai-verdict-1"
ITEM = "msg_synthetic_1"
INDEX = dict(output_index=0, content_index=0, item_id=ITEM)
_FAILURES = {
    "subscription_sharing_usage_limit_exceeded": "quota_limited",
    "subscription_sharing_usage_unavailable": "quota_unknown",
    "subscription_sharing_user_not_eligible": "not_entitled",
    "subscription_sharing_unsupported_capability": "unsupported",
    "subscription_sharing_route_not_supported": "unsupported",
    "subscription_sharing_invalid_user": "identity_unverified",
    "chatpass_v2_scope_not_authorized": "scope_missing",
    "chatpass_v2_invalid_authorization_context": "scope_missing",
}


@dataclass(frozen=True, slots=True)
class StreamResult:
    status: str
    packet: Packet | None = None
    wire: bytes | None = field(default=None, repr=False, compare=False)


def _require(ok: bool) -> None:
    if not ok:
        raise ProbeError("malformed")


def frames(chunks: Iterable[bytes]) -> Iterator[tuple[bytes, bytes]]:
    """Split raw bytes before UTF-8 decoding. Bound each line, event and total response."""
    buffer = bytearray()
    name = b""
    data = []
    total = 0
    for count, chunk in enumerate(chunks):
        _require(type(chunk) is bytes and count < MAX_BYTES)
        total += len(chunk)
        if total > MAX_BYTES:
            raise ProbeError("oversize")
        buffer.extend(chunk)
        start = 0
        while (end := buffer.find(b"\n", start)) != -1:
            line = bytes(buffer[start:end]).removesuffix(b"\r")
            start = end + 1
            _require(len(line) <= 16384 and b"\r" not in line)
            if not line:
                if data:
                    yield name, b"\n".join(data)
                else:
                    _require(not name)
                name = b""
                data = []
                continue
            if line.startswith(b":"):
                line.decode("utf-8")
                continue
            field, separator, value = line.partition(b":")
            _require(bool(separator))
            if field == b"event":
                _require(not name and bool(value.strip()))
                name = value.removeprefix(b" ")
            else:
                _require(field == b"data" and len(data) < 64)
                data.append(value.removeprefix(b" "))
        del buffer[:start]
        _require(len(buffer) <= 16385)
    if buffer or name or data:
        raise ProbeError("incomplete")


def response_events(chunks: Iterable[bytes]) -> Iterator[dict]:
    for number, (name, raw) in enumerate(frames(chunks)):
        payload = parse_object(raw)
        event = payload.get("type")
        _require(number < 512 and type(payload.get("sequence_number")) is int)
        _require(payload["sequence_number"] == number)
        _require(isinstance(event, str) and (not name or name == event.encode("utf-8")))
        yield payload


def _header(event: dict, status: str) -> dict:
    _require(event.keys() == {"type", "sequence_number", "response"})
    response = as_object(event.get("response"))
    _require(response.get("id") == RID and response.get("model") == MODELS["openai"])
    _require(response.get("object") == "response" and response.get("status") == status)
    return response


def _failure(code: object) -> StreamResult:
    if type(code) is not str or not code:
        raise ProbeError("malformed")
    return StreamResult(_FAILURES.get(code, "failed"))


def _read(chunks: Iterable[bytes]) -> StreamResult:
    terminal = None
    created = done = False
    text = ""
    for number, event in enumerate(response_events(chunks)):
        _require(terminal is None)
        kind = event["type"]
        if kind == "error":
            # An error can precede response.created. Never display untrusted error text.
            terminal = _failure(event.get("code"))
            continue
        if kind == "response.created":
            _require(not created and number == 0)
            opened = _header(event, "in_progress")
            _require(opened.keys() == {"id", "model", "object", "status"})
            created = True
            continue
        _require(created)
        if kind in ("response.failed", "response.incomplete"):
            response = _header(event, kind.removeprefix("response."))
            if kind == "response.incomplete":
                terminal = StreamResult("incomplete")
            else:
                error = as_object(response.get("error"))
                terminal = _failure(error.get("code"))
            continue
        if kind in ("response.output_text.delta", "response.output_text.done"):
            _require(not done)
            key = "text" if kind.endswith(".done") else "delta"
            _require(event.keys() == {"type", "sequence_number", key, *INDEX})
            _require(all(type(event[k]) is type(v) and event[k] == v for k, v in INDEX.items()))
            part = event[key]
            _require(type(part) is str and bool(part))
            if key == "text":
                _require(part == text)
                done = True
            else:
                text += part
                _require(len(text.encode("utf-8")) <= 8192)
            continue
        _require(kind == "response.completed" and done and bool(text))
        response = _header(event, "completed")
        wire = json.dumps(response, sort_keys=True, allow_nan=False).encode()
        packet = parse("openai", "verdict", wire)
        _require(packet.payload.get("text") == text)
        terminal = StreamResult("complete", packet, wire)
    return terminal or StreamResult("interrupted")


def read_stream(chunks: Iterable[bytes]) -> StreamResult:
    """Keep truncated, refused and corrupted transcripts from yielding a partial verdict."""
    try:
        return _read(chunks)
    except ProbeError as exc:
        return StreamResult("interrupted" if exc.code == "incomplete" else "invalid")
    except (ConnectionError, TimeoutError):
        return StreamResult("interrupted")
    except (UnicodeError, ValueError, RecursionError):
        return StreamResult("invalid")
