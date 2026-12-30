"""Verify only the paired file-selection diagnostic, never an ordinary endurance run."""

import argparse
import csv
import io
import json
from pathlib import Path
from typing import TextIO

from .statement_memory import distribution

ORDER = {"a1": "buffer", "b1": "path", "b2": "path", "a2": "buffer"}
FIELDS = (
    "kind",
    "index",
    "elapsed_us",
    "request_us",
    "processes",
    "threads",
    "descriptors",
    "pssKiB",
    "heapKiB",
    "allocatedKiB",
    "backingKiB",
    "documents",
    "nodes",
    "listeners",
)
SPLIT = ("pss", "anon", "file", "shmem")
ROLES = ("main", "window")


def require(value: bool):
    if not value:
        raise ValueError("inconsistent file-selection record")


def count(x, minimum=0):
    return type(x) is int and minimum <= x <= 10**11


def validate(rows: list[dict]) -> dict:
    require(bool(rows) and all(type(r) is dict for r in rows))
    head = rows[0]
    method = head.get("method")
    require(method in ORDER.values() and head.get("level") in ("full", "trial"))
    full = head["level"] == "full"
    n, step = (96, 12) if full else (4, 2)
    require(
        head
        == dict(
            kind="setup",
            level=head["level"],
            method=method,
            pairs=n,
            step=step,
            warmup=1,
            rows=40000,
            bytes=[940092, 1000092],
        )
    )
    require(all(count(head[k], 1) for k in ("pairs", "step", "warmup", "rows")))
    require(all(count(b, 1) for b in head["bytes"]))
    require(rows[-1] == dict(kind="closed", pairs=n, editions=0))
    require(all(count(rows[-1][k]) for k in ("pairs", "editions")))
    sequence = [
        ("base", 0),
        *(("batch", i) for i in range(step, n + 1, step)),
        ("idle", n),
        ("collected", n),
        ("settled", n),
    ]
    require(len(rows) == len(sequence) + 2)
    times = []
    prior = 0
    for (phase, index), r in zip(sequence, rows[1:-1], strict=True):
        require(set(r) == {*FIELDS, *ROLES, "pair_us"})
        require(r["kind"] == phase and r["index"] == index)
        require(
            all(
                count(r[k], 0 if k in ("index", "request_us", "backingKiB") else 1)
                for k in FIELDS[1:]
            )
        )
        require(r["heapKiB"] <= r["allocatedKiB"] and r["processes"] == 7)
        for name in ROLES:
            m = r[name]
            require(type(m) is list and len(m) == 4 and all(count(i) for i in m))
            require(m[0] > 0 and abs(m[0] - sum(m[1:])) <= 3)
        require(r["main"][0] + r["window"][0] <= r["pssKiB"])
        batch = r["pair_us"]
        require(type(batch) is list and len(batch) == (step if phase == "batch" else 0))
        require(all(count(i, 1) for i in batch))
        times.extend(batch)
        require((r["request_us"] > 0) == (phase in ("base", "collected")))
        pause = {"idle": 30, "settled": 5}.get(phase, 0)
        floor = (pause if full else int(pause > 0)) * 1_000_000
        elapsed = r["elapsed_us"] - prior
        require(elapsed > 0 and elapsed >= max(0, floor - 2000) + sum(batch) + r["request_us"])
        prior = r["elapsed_us"]
    batches = rows[2:-4]
    base, idle, collected, end = rows[1], rows[-4], rows[-3], rows[-2]
    return dict(
        completed=full,
        method=method,
        pairs=n,
        elapsed_us=prior,
        time_us=distribution(times),
        peak_pss_kib=max(r["pssKiB"] for r in batches),
        window_peak_kib=max(r["window"][0] for r in batches),
        heap_peak_kib=max(r["heapKiB"] for r in batches),
        window_kib=[r["window"][0] for r in (base, idle, collected, end)],
        heap_kib=[r["heapKiB"] for r in (base, idle, collected, end)],
        dom_delta={k: end[k] - base[k] for k in ("documents", "nodes", "listeners")},
    )


def read(path: Path) -> list[dict]:
    return [json.loads(s) for s in path.read_bytes().splitlines()]


def export(root: Path, out: TextIO):
    runs = {}
    seen = set()
    for name, method in ORDER.items():
        rows = read(root / (name + ".jsonl"))
        data = validate(rows)
        require(data["completed"] and data["method"] == method)
        require(data == json.loads((root / (name + ".json")).read_bytes()))
        samples = rows[1:-1]
        signature = tuple(r["elapsed_us"] for r in samples)
        require(signature not in seen)
        seen.add(signature)
        runs[name] = samples
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["run", "method", *FIELDS, *(f"{r}_{k}_kib" for r in ROLES for k in SPLIT)])
    for name, items in runs.items():
        for row in items:
            writer.writerow(
                [
                    name,
                    ORDER[name],
                    *[row[k] for k in FIELDS],
                    *(num for role in ROLES for num in row[role]),
                ]
            )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("--csv", type=Path)
    args = p.parse_args()
    try:
        if args.csv:
            stream = io.StringIO(newline="")
            export(args.source, stream)
            with args.csv.open("x", encoding="utf-8", newline="") as f:
                f.write(stream.getvalue())
        else:
            print(json.dumps(validate(read(args.source)), indent=2))
    except (KeyError, TypeError, OSError, ValueError) as e:
        p.error(str(e))
