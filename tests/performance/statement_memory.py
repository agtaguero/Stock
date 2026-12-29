"""Validate the isolated statement replay, keeping active and idle samples separate."""

import argparse
import json
from math import ceil
from pathlib import Path
from statistics import median

from .http_mix import Record

BYTES = {"income": 262220, "disclosures": 350376}
REST = {40: [1, 3], 1200: [1, 5, 15, 30, 60]}
COUNTERS = (
    "pssKiB",
    "mainKiB",
    "rendererKiB",
    "mainHeapKiB",
    "mainExternalKiB",
    "mainBuffersKiB",
    "heapKiB",
    "backingKiB",
    "processes",
    "threads",
    "descriptors",
)


def distribution(values: list) -> Record:
    ordered = sorted(values)
    return {
        "n": len(values),
        "low": ordered[0],
        "median": median(values),
        "p95": ordered[ceil(0.95 * len(ordered)) - 1],
        "high": ordered[-1],
    }


def matches(record: Record, expected: Record) -> bool:
    return all(type(record.get(k)) is type(v) and record[k] == v for k, v in expected.items())


def analyze(rows: list[Record]) -> Record:
    if len(rows) < 3:
        raise ValueError("missing statement replay")
    setup, before, end = rows[0], rows[1], rows[-1]
    jobs, source = setup.get("jobs"), setup.get("format")
    step = 20
    if (
        type(jobs) is not int
        or jobs not in REST
        or not isinstance(source, str)
        or source not in BYTES
        or len(rows) != 3 + jobs // step + len(REST[jobs])
        or not matches(
            setup, dict(kind="setup", step=step, bytes=BYTES[source], rows=4000, fields=5)
        )
        or not matches(before, dict(kind="before", index=0))
    ):
        raise ValueError("unexpected input or missing memory samples")
    payload = end.get("payload")
    if payload not in ("string", "object") or not matches(
        end,
        dict(
            kind="complete",
            jobs=jobs,
            checkedRows=jobs * 4000,
            checkedFields=jobs * 20000,
            editions=0,
        ),
    ):
        raise ValueError("missing completion, incomplete rows or unexpected edition")
    active = rows[2 : 2 + jobs // step]
    after = rows[2 + jobs // step : -1]
    previous = -1
    for row in rows[1:-1]:
        elapsed = row.get("elapsed_ms")
        if type(elapsed) is not int or elapsed <= previous:
            raise ValueError("elapsed time did not advance")
        previous = elapsed
        if any(
            type(row.get(k)) is not int or row[k] < (0 if k == "mainBuffersKiB" else 1)
            for k in COUNTERS
        ):
            raise ValueError("invalid process or heap counter")
        if row["processes"] < 3 or max(row["rendererKiB"], row["mainKiB"]) > row["pssKiB"]:
            raise ValueError("inconsistent process tree")
    times = []
    previous = before["elapsed_ms"]
    for i, row in enumerate(active, 1):
        batch = row.get("times")
        if (
            not matches(row, dict(kind="batch", index=i * step, payload=payload))
            or not isinstance(batch, list)
            or len(batch) != step
            or any(type(t) is not int or t <= 0 for t in batch)
            or sum(batch) > (row["elapsed_ms"] - previous + 5) * 1000
        ):
            raise ValueError("invalid batch, timing or payload")
        times.extend(t / 1000 for t in batch)
        previous = row["elapsed_ms"]
    idle_ms = []
    for seconds, row in zip(REST[jobs], after, strict=True):
        duration = row["elapsed_ms"] - previous
        if not matches(row, dict(kind="rest", index=seconds)) or duration < 1000 * seconds - 10:
            raise ValueError("missing idle interval or premature sample")
        idle_ms.append(duration)
    result = dict(
        format=source,
        bytes=BYTES[source],
        payload=payload,
        pairs=jobs,
        elapsed_ms=previous - before["elapsed_ms"],
        times_ms=distribution(times),
        idle_ms=idle_ms,
    )
    for k in COUNTERS:
        values = [row[k] for row in active]
        result[k] = {
            **distribution(values),
            "initial": before[k],
            "peak_at": active[values.index(max(values))]["index"],
            "post": [row[k] for row in after],
        }
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    report = analyze([json.loads(s) for s in parser.parse_args().input.read_text().splitlines()])
    print(json.dumps(report, indent=2, allow_nan=False))
