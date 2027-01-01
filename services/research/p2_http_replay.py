"""Interpret a bounded HTTP response *after* transfer framing for B-SIX.

There is no client, destination, identity, key, automatic retry or provider
selection here. Only the existing synthetic two-turn comparison can issue a
request. Never use error bodies as SSE, meter readings, or user-facing text.
"""

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from typing import Literal

from packages.contracts.pilot_research import CloudProvider

from .model_protocol import MAX_BYTES
from .p2_reconcile import (
    EXPECTED,
    Acknowledgement,
    Permission,
    Review,
    comparison_body,
)
from .p2_reservations import Ticket
from .pilot_protocol import Stage

type Outcome = Literal[
    "complete",
    "redirect",
    "access",
    "payment",
    "limited",
    "timeout",
    "service",
    "http",
    "headers",
    "media",
    "encoding",
    "length",
    "oversize",
    "broken",
    "protocol",
]
type Headers = Iterable[tuple[bytes, bytes]]
_CONTENT_TYPE = re.compile(
    rb'text/event-stream(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?',
    re.ASCII | re.IGNORECASE,
)
_FIELDS = {
    b"content-type",
    b"content-length",
    b"content-encoding",
    b"transfer-encoding",
    b"retry-after",
}
_MAX_HEADER_BYTES = 16 * 1024
_MAX_WAIT = 86400


@dataclass(frozen=True, slots=True)
class Turn:
    path: str
    ticket: Ticket = field(repr=False)
    body: bytes = field(repr=False)


@dataclass(frozen=True, slots=True)
class Result:
    outcome: Outcome
    acknowledgement: Acknowledgement
    wait_seconds: int | None = None


def issue(
    review: Review,
    provider: CloudProvider,
    stage: Stage,
    permission: Permission,
    now: int,
) -> Turn | None:
    """One durable handoff. A second caller does not get another copy."""
    ticket = review.handoff(provider, stage, permission, now)
    if ticket is None:
        return None
    path = "/v1/responses" if provider == "openai" else "/v1/chat/completions"
    body = comparison_body(provider, EXPECTED if stage == "verdict" else None)
    return Turn(path, ticket, body)


def _fields(headers: Headers) -> dict[bytes, bytes] | None:
    # Preserve multiplicity. Do not take a comma-joined dictionary from a client.
    total = 0
    selected = {}
    for i, pair in enumerate(headers):
        if i >= 96 or type(pair) is not tuple or len(pair) != 2:
            return None
        key, raw = pair
        if type(key) is not bytes or type(raw) is not bytes:
            return None
        total += len(key) + len(raw) + 4
        if total > _MAX_HEADER_BYTES or not re.fullmatch(rb"[!#$%&'*+.^_\x60|~0-9a-zA-Z-]+", key):
            return None
        if any(c in raw for c in (b"\r", b"\n", b"\x00")):
            return None
        key = key.lower()
        if key in _FIELDS:
            if key in selected:
                return None
            selected[key] = raw.strip(b" \t")
    return selected


def _number(raw: bytes) -> int | None:
    return int(raw) if 1 <= len(raw) <= 10 and raw.isdigit() else None


def _start(status: int, headers: Headers) -> tuple[Outcome | None, int | None, int | None]:
    if type(status) is not int or not 100 <= status <= 599:
        return "http", None, None
    fields = _fields(headers)
    if fields is None:
        return "headers", None, None
    if status != 200:
        reason: Outcome
        wait = None
        if 300 <= status < 400:
            reason = "redirect"
        elif status in (401, 403):
            reason = "access"
        elif status == 402:
            reason = "payment"
        elif status == 429:
            reason = "limited"
        elif status in (408, 504):
            reason = "timeout"
        elif status >= 500:
            reason = "service"
        else:
            reason = "http"
        if status in (429, 503):
            delay = _number(fields.get(b"retry-after", b""))
            wait = delay if delay is not None and delay <= _MAX_WAIT else None
        return reason, None, wait
    if not _CONTENT_TYPE.fullmatch(fields.get(b"content-type", b"")):
        return "media", None, None
    if fields.get(b"content-encoding", b"identity").lower() != b"identity":
        return "encoding", None, None
    # The client supplies raw message content with chunk framing removed.
    if b"transfer-encoding" in fields and (
        fields[b"transfer-encoding"].lower() != b"chunked" or b"content-length" in fields
    ):
        return "headers", None, None
    size = None
    if b"content-length" in fields:
        size = _number(fields[b"content-length"])
        if not size:
            return "length", None, None
        if size > MAX_BYTES:
            return "oversize", None, None
    return None, size, None


def receive(
    review: Review,
    ticket: Ticket,
    now: int,
    status: int,
    headers: Headers,
    chunks: Iterable[bytes],
) -> Result:
    """Never turn HTTP success into authorization. Metering and application stay separate.

    The caller owns the response and must close it even on early rejection.
    Convert a transport timeout to TimeoutError, other transport errors to
    OSError. A broken exchange before headers uses interrupted() below.
    """
    try:
        failed, length, wait = _start(status, headers)
    except TimeoutError:
        return interrupted(review, ticket, now, timeout=True)
    except (OSError, TypeError, ValueError):
        return interrupted(review, ticket, now, timeout=False)
    if failed:
        return Result(failed, review.receive(ticket, (), now), wait)

    reason: Outcome | None = None

    def bounded() -> Iterator[bytes]:
        nonlocal reason
        total = 0
        try:
            for i, chunk in enumerate(chunks):
                if type(chunk) is not bytes:
                    reason = "broken"
                    break
                total += len(chunk)
                if total > MAX_BYTES or i >= MAX_BYTES:
                    reason = "oversize"
                    break
                if length is not None and total > length:
                    reason = "length"
                    break
                if chunk:
                    yield chunk
            else:
                if length is None or total == length:
                    return
                reason = "length"
        except TimeoutError:
            reason = "timeout"
        except (OSError, TypeError, ValueError):
            reason = "broken"
        # A terminal SSE message alone does not certify that HTTP finished.
        raise OSError("incomplete test exchange") from None

    ack = review.receive(ticket, bounded(), now)
    return Result(reason or ("complete" if ack in ("recorded", "duplicate") else "protocol"), ack)


def interrupted(
    review: Review,
    ticket: Ticket,
    now: int,
    *,
    timeout: bool,
) -> Result:
    """No response head. Do not synthesize a meter or assume nothing was sent."""
    return Result("timeout" if timeout else "broken", review.receive(ticket, (), now))
