"""Distinguish observation cost, deliberate gaps and on-screen comparisons."""

import argparse
import json
from itertools import pairwise
from math import ceil
from pathlib import Path
from statistics import median

from .http_mix import Record

TARGETS = (0, 999, 1499, 1999)
COUNTERS = ("pssKiB", "rendererKiB", "heapKiB", "processes", "threads", "descriptors")


def _numbers(row: Record, names: tuple[str, ...], minimum: int = 0) -> None:
    if any(type(row.get(n)) is not int or row[n] < minimum for n in names):
        raise ValueError("missing or invalid measurement")


def _stats(values: list[int]) -> Record:
    ordered = sorted(values)
    return {
        "samples": len(values),
        "median": median(ordered),
        "p95": ordered[ceil(0.95 * len(values)) - 1],
        "max": ordered[-1],
    }


def analyze(rows: list[Record]) -> Record:
    if not rows:
        raise ValueError("missing run")
    setup = rows[0]
    _numbers(setup, ("jobs", "every", "bytes", "step"))
    jobs, every, step = (setup[k] for k in ("jobs", "every", "step"))
    if (
        setup.get("kind") != "setup"
        or setup["bytes"] != 350376
        or (jobs, every) not in ((4, 2), (240, 10))
        or step not in (0, 3000)
    ):
        raise ValueError("invalid run settings")
    rests = (1, 3) if jobs == 4 else (1, 5, 15, 30, 60)
    stream = iter(rows[1:])
    resources: list[Record] = []
    pairs: list[Record] = []

    def take(kind: str, index: int) -> Record:
        row = next(stream, {})
        _numbers(row, ("index", "at"))
        if row.get("kind") != kind or row["index"] != index:
            raise ValueError("unexpected or reordered record")
        return row

    def sample(kind: str, index: int) -> Record:
        row = take(kind, index)
        _numbers(row, COUNTERS, 1)
        _numbers(row, ("cost",))
        if row["processes"] < 3 or row["rendererKiB"] > row["pssKiB"]:
            raise ValueError("invalid process counters")
        resources.append(row)
        return row

    initial = sample("before", 0)
    finish = initial["at"] + initial["cost"]
    for i in range(1, jobs + 1):
        watched = i % every == 0
        visible = sample("visible", i) if watched else None
        row = take("pair", i)
        _numbers(row, ("target", "observer"))
        _numbers(row, ("first", "second", "displayed", "clear", "total"), 1)
        start = row["at"]
        end = start + row["total"]
        if (
            row["target"] != TARGETS[(i - 1) % 4]
            or start < finish
            or (pairs and start - pairs[-1]["at"] < step - 3)
            or row["displayed"] < row["first"] + row["second"]
            or row["total"] != row["displayed"] + row["observer"] + row["clear"]
        ):
            raise ValueError("sequence, target or action duration changed")
        if visible is not None:
            clear_at = start + row["displayed"] + row["observer"]
            if (
                visible["at"] < start + row["displayed"]
                or visible["at"] + visible["cost"] > clear_at
            ):
                raise ValueError("visible observation outside the comparison")
            cleared = sample("cleared", i)
            if cleared["at"] < end:
                raise ValueError("sample before clear")
            finish = cleared["at"] + cleared["cost"]
        else:
            finish = end
        pairs.append(row)
    for seconds in rests:
        row = sample("rest", seconds)
        if row["at"] < finish:
            raise ValueError("observation order")
        finish = row["at"] + row["cost"]
    last = next(stream, {})
    _numbers(last, ("jobs", "visibleChecks", "rowsPerPair", "editions", "closedAt"))
    if (
        last.get("kind") != "complete"
        or next(stream, None) is not None
        or last["jobs"] != jobs
        or last["visibleChecks"] != jobs
        or last["editions"] != 0
        or last["rowsPerPair"] != 4000
        or last["closedAt"] < resources[-len(rests) - 1]["at"] + resources[-len(rests) - 1]["cost"]
    ):
        raise ValueError("missing or invalid close")
    lag = [
        r["at"] - last["closedAt"] - t * 1000
        for r, t in zip(resources[-len(rests) :], rests, strict=True)
    ]
    if min(lag) < -3:
        raise ValueError("short quiet period")
    return {
        "completed": jobs == 240,
        "pairs": jobs,
        "step_ms": step,
        "time_ms": {
            k: _stats([row[k] for row in pairs])
            for k in ("first", "second", "displayed", "clear", "total")
        },
        "active_ms": _stats([r["total"] - r["observer"] for r in pairs]),
        "elapsed_ms": last["closedAt"] - pairs[0]["at"],
        "spacing_ms": _stats([b["at"] - a["at"] for a, b in pairwise(pairs)]),
        "sampling_ms": sum(r["cost"] for r in resources),
        "samples": len(resources),
        "rest_lag_ms": lag,
        "peaks": {
            stage: {k: max(r[k] for r in resources if r["kind"] == stage) for k in COUNTERS}
            for stage in ("visible", "cleared")
        },
        "points": {
            stage: {k: r[k] for k in COUNTERS}
            for stage, r in zip(
                ("before", *(f"rest_{t}" for t in rests)),
                (initial, *resources[-len(rests) :]),
                strict=True,
            )
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.path.read_text(encoding="utf-8").splitlines()]
    print(json.dumps(analyze(rows), indent=2))


if __name__ == "__main__":
    main()
