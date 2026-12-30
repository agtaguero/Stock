"""Check the optional renderer timeline. Keep no URLs, model I/O, absolute times or PIDs."""

import math
from collections.abc import Sequence

from .http_mix import Record

EVENTS = ("tasks", "animation", "minor", "major")
META = {"sent", "treeStart", "begin", "end", "drift", "offset"}


def _number(value: object) -> bool:
    return (
        (type(value) is int or type(value) is float)
        and abs(value) <= 1_000_000
        and math.isfinite(value)
    )


def _verify(trace: Record, frames: list[Record], duration: int) -> None:
    if not isinstance(trace, dict) or set(trace) != META.union(EVENTS):
        raise ValueError("unexpected renderer timeline")
    if not all(_number(trace[k]) for k in ("begin", "end", "drift", "treeStart")):
        raise ValueError("invalid time")
    offsets = trace["offset"]
    if (
        not isinstance(offsets, list)
        or len(offsets) != 2
        or not all(_number(v) and abs(v) <= 5 for v in offsets)
        or abs(trace["drift"]) > 5
    ):
        raise ValueError("renderer clocks disagree")
    sent = trace["sent"]
    if (
        not frames
        or not isinstance(sent, list)
        or len(sent) != len(frames)
        or any(type(n) is not int or not 0 <= n <= duration for n in sent)
        or sent[0] != 0
        or not trace["begin"] - 5 <= trace["treeStart"] <= 0
        or trace["end"] + 5 < sent[-1] + frames[-1]["next_ms"]
        or trace["end"] + 5 < trace["treeStart"] + duration
        or trace["end"] > trace["treeStart"] + duration + 30000
    ):
        raise ValueError("invalid renderer window")
    for i, frame in enumerate(frames):
        if not (0 <= frame["ready_ms"] <= frame["next_ms"]):
            raise ValueError("invalid renderer delay")
        if i:
            gap = frame["interval_ms"] + frames[i - 1]["next_ms"] - frame["next_ms"]
            if sent[i] - sent[i - 1] != gap or gap < 0:
                raise ValueError("timeline differs from independently logged intervals")
    for key in EVENTS:
        data = trace[key]
        if not isinstance(data, list):
            raise ValueError("missing event list")
        previous = trace["begin"] - 1
        for event in data:
            if (
                not isinstance(event, list)
                or len(event) != (4 if key in ("minor", "major") else 2)
                or not _number(event[0])
                or not _number(event[1])
                or event[0] < previous
                or event[1] < 0
                or event[0] + event[1] > trace["end"] + 5
            ):
                raise ValueError("invalid event extent")
            if any(
                v is not None and (type(v) is not int or not 0 <= v <= 2**32) for v in event[2:]
            ):
                raise ValueError("invalid heap counter")
            previous = event[0]


def overlap(events: Sequence[Sequence[float]], left: float, right: float) -> float:
    """Length of the union clipped to one display interval. Input must be ordered."""
    total = 0.0
    for item in events:
        start, length = item[:2]
        if start >= right:
            break
        a, b = max(start, left), min(start + length, right)
        if b > a:
            total += b - a
            left = b
    return round(total, 1)


def align(trace: Record | None, frames: list[Record], duration: int) -> list[Record]:
    if trace is not None:
        _verify(trace, frames, duration)
    rows = []
    sent = 0
    for i, frame in enumerate(frames):
        if i:
            sent += frame["interval_ms"] + frames[i - 1]["next_ms"] - frame["next_ms"]
        when = sent + frame["ready_ms"]
        painted = sent + frame["next_ms"]
        item = {
            "sequence": frame["sequence"],
            "sent": sent,
            "until_ready": frame["ready_ms"],
            "next_frame": frame["next_ms"] - frame["ready_ms"],
            "total": frame["next_ms"],
        }
        if trace is not None:
            for name in EVENTS:
                events = trace[name]
                item[name] = overlap(events, sent, painted)
                item[name + "_before"] = overlap(events, sent, when)
                item[name + "_after"] = overlap(events, when, painted)
        rows.append(item)
    return rows


def count(trace: object, frames: list[Record], duration: int) -> Record:
    if not isinstance(trace, dict):
        raise ValueError("missing renderer timeline")
    rows = align(trace, frames, duration)
    groups = {}
    for name, batch in [
        ("all", rows),
        ("over_50", [r for r in rows if r["total"] > 50]),
        ("over_200", [r for r in rows if r["total"] > 200]),
    ]:
        groups[name] = {
            "frames": len(batch),
            **{k: sum(r[k] >= 5 for r in batch) for k in EVENTS},
            "either_gc": sum(r["minor"] >= 5 or r["major"] >= 5 for r in batch),
            "neither": sum(all(r[k] < 5 for k in EVENTS) for r in batch),
        }
    return {"events": {k: len(trace[k]) for k in EVENTS}, "overlaps": groups}
