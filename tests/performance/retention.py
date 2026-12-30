"""Check synthetic statement retention diagnostics separately from passive memory runs."""

import argparse
import csv
import json
from pathlib import Path
from typing import TextIO

from .statement_memory import distribution

ORDER = {"a1": "observe", "b1": "collect", "b2": "collect", "a2": "observe"}
COUNTERS = (
    "pssKiB",
    "rendererKiB",
    "heapKiB",
    "allocatedKiB",
    "backingKiB",
    "documents",
    "nodes",
    "listeners",
    "processes",
    "threads",
    "descriptors",
)
FIELDS = ("kind", "index", "elapsed_us", *COUNTERS)
ACTIONS = {"base", "action", "final"}


def validate(rows: list[dict]) -> dict:
    if not rows or not all(type(r) is dict for r in rows):
        raise ValueError("empty or malformed session")
    first = rows[0]
    jobs, condition = first.get("jobs"), first.get("condition")
    full = jobs == 1200
    step = 20
    every = 300 if full else 20
    if (
        type(jobs) is not int
        or jobs not in (40, 1200)
        or condition not in ("observe", "collect")
        or first
        != dict(
            kind="setup",
            jobs=jobs,
            every=every,
            condition=condition,
            version=0,
            rows=4000,
            fields=5,
            bytes=350376,
            step=step,
        )
        or any(type(v) is not int for k, v in first.items() if k not in ("kind", "condition"))
    ):
        raise ValueError("wrong synthetic workload")
    pos = 1
    previous = 0

    def sample(kind: str, index: int, wait: int = 0) -> dict:
        nonlocal pos, previous
        if pos >= len(rows):
            raise ValueError("missing sample")
        r = rows[pos]
        pos += 1
        extras = (
            {"collect", "request_us"}
            if kind in ACTIONS
            else ({"times"} if kind == "read" else set())
        )
        if (
            set(r) != set(FIELDS) | extras
            or r["kind"] != kind
            or type(r["index"]) is not int
            or r["index"] != index
        ):
            raise ValueError("missing or unexpected phase")
        if any(
            type(r[k]) is not int or r[k] < (0 if k == "backingKiB" else 1)
            for k in (*COUNTERS, "elapsed_us")
        ):
            raise ValueError("invalid counter")
        if r["processes"] < 3 or r["pssKiB"] < r["rendererKiB"] or r["allocatedKiB"] < r["heapKiB"]:
            raise ValueError("inconsistent counters")
        elapsed = r["elapsed_us"] - previous
        if elapsed <= 0 or elapsed < wait * 1000 - 2000:
            raise ValueError("short pause or reversed clock")
        previous = r["elapsed_us"]
        if kind in ACTIONS:
            collect = kind != "action" or condition == "collect"
            if (
                r["collect"] is not collect
                or type(r["request_us"]) is not int
                or not 1 <= r["request_us"] <= elapsed
            ):
                raise ValueError("wrong action or duration")
        if kind == "read":
            t = r["times"]
            if (
                type(t) is not list
                or len(t) != step
                or any(type(x) is not int or x < 1 for x in t)
                or sum(t) > elapsed + 1000
            ):
                raise ValueError("bad batch times")
        return r

    base = sample("base", 0)
    groups = []
    reading = []
    for i in range(step, jobs + 1, step):
        reading.append(sample("read", i))
        if i % every == 0:
            paused = sample("paused", i, 5000 if full else 250)
            action = sample("action", i)
            settled = sample("settled", i, 10000 if full else 250)
            groups.append(
                {
                    "pairs": i,
                    "request_us": action["request_us"],
                    **{k: [s[k] for s in (reading[-1], paused, action, settled)] for k in COUNTERS},
                }
            )
    idle = sample("idle", jobs, 45000 if full else 500)
    final = sample("final", jobs)
    post = sample("post", jobs, 1000 if full else 250)
    if (
        len(rows) != pos + 1
        or rows[-1]
        != dict(
            kind="complete",
            jobs=jobs,
            checkedRows=jobs * 4000,
            checkedFields=jobs * 20000,
            editions=0,
        )
        or any(type(v) is not int for k, v in rows[-1].items() if k != "kind")
    ):
        raise ValueError("unclean shutdown")
    return dict(
        completed=full,
        condition=condition,
        jobs=jobs,
        elapsed_us=post["elapsed_us"],
        times_us=distribution([v for r in reading for v in r["times"]]),
        read_max={k: max(s[k] for s in reading) for k in COUNTERS},
        groups=groups,
        endpoints={k: [r[k] for r in (base, idle, final, post)] for k in COUNTERS},
        final_request_us=final["request_us"],
    )


def check(file: Path) -> dict:
    return validate([json.loads(line) for line in file.read_bytes().splitlines()])


def export(root: Path, stream: TextIO):
    reports = {}
    seen = set()
    for name, expected in ORDER.items():
        raw = root / (name + ".jsonl")
        summary = check(raw)
        if (
            not summary["completed"]
            or summary["condition"] != expected
            or json.loads(raw.with_suffix(".json").read_bytes()) != summary
        ):
            raise ValueError("wrong run or stored summary")
        signature = tuple(
            r["elapsed_us"] for r in map(json.loads, raw.read_bytes().splitlines()[1:-1])
        )
        if signature in seen:
            raise ValueError("reused session")
        seen.add(signature)
        reports[name] = summary
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(["run", "condition", *FIELDS, "collect", "request_us"])
    for name, d in reports.items():
        for row in map(json.loads, (root / (name + ".jsonl")).read_bytes().splitlines()[1:-1]):
            writer.writerow(
                [
                    name,
                    d["condition"],
                    *[row[k] for k in FIELDS],
                    row.get("collect"),
                    row.get("request_us"),
                ]
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--csv", type=Path)
    args = parser.parse_args()
    if args.csv:
        with args.csv.open("x", encoding="utf-8", newline="") as f:
            export(args.source, f)
    else:
        print(json.dumps(check(args.source), indent=2))
