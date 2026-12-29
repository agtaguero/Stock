"""Publish the two preregistered desktop runs without embedding private telemetry."""

import argparse
import hashlib
import json
import math
from collections import Counter
from pathlib import Path

from . import summary
from .http_mix import Record
from .offline_page import with_data

ORDER = ("a1", "b1", "b2", "a2")
PHASES = ("busy", "quiet")
ANIMATIONS = ("switch", "drag", "scroll_with_worker", "drawer", "scale")
SCALE = ("regular", "reduced", "static")
MIXED = ("baseline", "backfill", "factor", "stress")
SINGLE = ("warmup", "load_mount", "end")
_TEMPLATE = Path(__file__).with_name("installed-report.html")


def series(values: list[float], *, expected: int | None = None) -> list[float]:
    if (
        not values
        or (expected is not None and len(values) != expected)
        or any(type(v) not in (float, int) or not math.isfinite(v) or v < 0 for v in values)
    ):
        raise ValueError("unexpected timing or sample count")
    return values


def desktop(rows: list[Record]) -> Record:
    counts = Counter(row["name"] for row in rows if "status" in row)
    if rows[-1].get("timed_launch") is not True:
        raise ValueError("missing desktop launch stages")
    animations = [row for row in rows if row["name"] == "animation"]
    if counts != summary.MINIMUM or [row["kind"] for row in animations] != list(ANIMATIONS):
        raise ValueError("expected one desktop sequence including the five frame series")
    data = {}
    for name, count in summary.MINIMUM.items():
        group = [row for row in rows if row["name"] == name]
        field = "next_ms" if name in ("switch", "search", "drag", "release", "load") else "ms"
        if field == "next_ms":
            ready = series([r["ready_ms"] for r in group], expected=count)
            if any(start > r[field] for r, start in zip(group, ready, strict=True)):
                raise ValueError("time to readiness exceeds the next frame")
        data[name] = series([row[field] for row in group], expected=count)
    for row in animations:
        data["frame." + row["kind"]] = series(row["intervals_ms"])
    for name in SINGLE:
        samples = [row["pssKiB"] for row in rows if row["name"] == name]
        if len(samples) != 1 or type(samples[0]) is not int or samples[0] <= 0:
            raise ValueError("missing or invalid single-window PSS")
        data["pss." + name] = [samples[0] / 1024]
    return data


def scale(rows: list[Record]) -> Record:
    if len(rows) != 31:
        raise ValueError("expected 10 blocks with 3 modes")
    return {
        "scale." + mode: series(
            [v for row in rows[:-1] if row["mode"] == mode for v in row["intervals_ms"]]
        )
        for mode in SCALE
    }


def mixed(rows: list[Record]) -> Record:
    result = {}
    for stage in MIXED:
        trials = [r for r in rows if r["name"] == "switch" and r["phase"] == stage]
        for field in ("next_ms", "follow_ms"):
            name = stage + "." + field
            result[name] = series([r[field] for r in trials if r["confirmed"]], expected=100)
            extra = [r[field] for r in trials if not r["confirmed"]]
            result[name + ".boundary"] = series(extra) if extra else []
    return result


def history(rows: list[Record]) -> Record:
    if rows[-1].get("timed_launch") is not True or sum(r["name"] == "launch" for r in rows) != 100:
        raise ValueError("missing history launches")
    return {
        key: series([row["ms"] for row in rows if row["name"] == key], expected=100)
        for prefix in ("first", "repeat")
        for period in summary.BARS
        for key in (prefix + "." + period,)
    }


def stream(rows: list[Record]) -> Record:
    result = {}
    for name, count, fields in (
        ("stream", 100, ("work_ms", "ipc_ms", "render_ms", "next_ms")),
        ("service_recovery", 20, ("restart_ms", "next_ms", "total_ms")),
    ):
        group = [row for row in rows if row["name"] == name]
        for field in fields:
            result[name + "." + field] = series([r[field] for r in group], expected=count)
    return result


_CHECKS = {
    "desktop": (summary.desktop, desktop),
    "scale": (summary.scale, scale),
    "mixed": (summary.mixed, mixed),
    "history": (summary.history, history),
    "stream": (summary.stream, stream),
}


def read(path: Path, kind: str, seen: set[bytes]) -> Record:
    """Require an exact complete log/summary pair and reject reused logs."""
    raw = path.with_suffix(".jsonl").read_bytes()
    rows = [json.loads(line) for line in raw.splitlines()]
    checker, collect = _CHECKS[kind]
    stats = checker(rows)
    if not stats["completed"] or stats != json.loads(path.with_suffix(".json").read_bytes()):
        raise ValueError("incomplete log or inconsistent summary")
    if any(r["name"] == "end" or r.get("status", "ok") != "ok" for r in rows[:-1]):
        raise ValueError("failed attempt or multiple runs in one log")
    result = collect(rows)
    digest = hashlib.sha256(json.dumps(result, allow_nan=False, sort_keys=True).encode()).digest()
    if digest in seen:
        raise ValueError("a log was reused across runs")
    seen.add(digest)
    return result


def collect_runs(folder: Path, phase: str, seen: set[bytes]) -> Record:
    if phase not in PHASES:
        raise ValueError("unknown phase")
    base = folder / ("desktop-" + phase)
    desktop_runs = []
    for tag in ORDER:
        data = {}
        for kind in ("desktop", "scale", "mixed", "history"):
            data.update(read(base / f"ubuntu-{tag}-{kind}", kind, seen))
        desktop_runs.append(data)
    service = read(folder / "stream" / ("stream-" + phase), "stream", seen)
    return {"desktop": desktop_runs, "service": service}


def render(folder: Path) -> str:
    seen: set[bytes] = set()
    phases = [collect_runs(folder, phase, seen) for phase in PHASES]
    return with_data(_TEMPLATE, "__BENCHMARKS__", phases)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    page = render(args.folder)
    with args.output.open("x", encoding="utf-8") as f:
        f.write(page)


if __name__ == "__main__":
    main()
