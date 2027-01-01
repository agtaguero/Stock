"""Local accounting of a stripped cloud usage object, never of prompts or identities.

No credentials, network, prices, quotas or inference. A valid count is not a
receipt of payment, identity, authorization or completion of a research step.
"""

from dataclasses import dataclass
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.research.model_protocol import ProbeError, parse_object

MAX_FILE = 4096
MAX_COUNT = 1_000_000_000
type Problem = Literal["format", "total", "cache", "output"]


@dataclass(frozen=True, slots=True)
class Counts:
    incoming: int
    outgoing: int
    total: int
    read: int | None
    write: int | None
    ordinary: int | None
    short: int | None
    long: int | None
    missed: int | None
    reasoning: int | None
    safety: int | None


def _details(data: dict, key: str, allowed: set[str]) -> dict:
    if key not in data:
        return {}
    block = data[key]
    if type(block) is not dict or not block or not block.keys() <= allowed:
        raise ValueError
    return block


def _count(data: dict, key: str) -> int:
    n = data.get(key)
    if type(n) is not int or not 0 <= n <= MAX_COUNT:
        raise ValueError
    return n


def _optional(data: dict, key: str) -> int | None:
    if key not in data:
        return None
    return _count(data, key)


def consistent_hits(read: int, missed: int, nested: int | None, incoming: int) -> bool:
    """Compare validated counters without charging for the same hit twice."""
    return read + missed == incoming and (nested is None or read == nested)


def _unpack(provider: CloudProvider, data: dict) -> Counts | Problem:
    responses = provider == "openai"
    deep = provider == "deepseek"
    a, b = (
        ("input_tokens", "output_tokens") if responses else ("prompt_tokens", "completion_tokens")
    )
    inp, out = a + "_details", b + "_details"
    allowed = {a, b, "total_tokens", inp, out}
    if deep:
        allowed |= {"prompt_cache_hit_tokens", "prompt_cache_miss_tokens"}
    if not data.keys() <= allowed:
        return "format"

    incoming, outgoing, total = _count(data, a), _count(data, b), _count(data, "total_tokens")
    output = _details(
        data, out, {"reasoning_tokens", "safety_tokens"} if deep else {"reasoning_tokens"}
    )
    reasoning = _optional(output, "reasoning_tokens")
    safety = _optional(output, "safety_tokens")

    allowed = {"cached_tokens"}
    if responses:
        allowed |= {"cache_write_tokens", "cache_write_tokens_details"}
    elif not deep:
        allowed.add("cache_creation_input_tokens")
    details = _details(data, inp, allowed)
    nested = _optional(details, "cached_tokens")
    read, write, short, long, missed = nested, None, None, None, None
    if deep:
        read = _count(data, "prompt_cache_hit_tokens")
        missed = _count(data, "prompt_cache_miss_tokens")
    elif responses:
        write = _optional(details, "cache_write_tokens")
        duration = _details(
            details, "cache_write_tokens_details", {"ttl_30m_tokens", "ttl_12h_tokens"}
        )
        if duration:
            short, long = _count(duration, "ttl_30m_tokens"), _count(duration, "ttl_12h_tokens")
            if write is None:
                return "format"
    else:
        write = _optional(details, "cache_creation_input_tokens")

    if total != incoming + outgoing:
        return "total"
    if any(v is not None and v > outgoing for v in (reasoning, safety)):
        return "output"
    if missed is not None and (read is None or not consistent_hits(read, missed, nested, incoming)):
        return "cache"
    if short is not None and long is not None and short + long != write:
        return "cache"
    if (read or 0) + (write or 0) > incoming:
        return "cache"
    # The lower bound above also holds for partially reported details. Only
    # derive the exact remainder if BOTH inputs were positively reported.
    ordinary = None if read is None or write is None else incoming - read - write
    return Counts(
        incoming, outgoing, total, read, write, ordinary, short, long, missed, reasoning, safety
    )


def review(provider: CloudProvider, usage: object) -> Counts | Problem:
    """Check parsed counters. The stricter stream contract remains independent."""
    if (
        type(provider) is not str
        or provider not in ("openai", "deepseek", "qwen")
        or type(usage) is not dict
    ):
        return "format"
    try:
        return _unpack(provider, usage)
    except ValueError:
        return "format"


def inspect_usage(provider: CloudProvider, payload: bytes) -> Counts | Problem:
    """No exception includes raw data. Limit input to canonical integer JSON."""
    if type(payload) is not bytes or not 0 < len(payload) <= MAX_FILE:
        return "format"
    body = payload.removeprefix(b"\xef\xbb\xbf")
    # Fields are unescaped ASCII, the only legal values are counters or
    # nonempty detail objects. Reject -0 before decoding drops its sign.
    if not body.isascii() or b"\\" in body or b"-" in body or b"." in body:
        return "format"
    try:
        data = parse_object(body)
    except ProbeError:
        return "format"
    return review(provider, data)
