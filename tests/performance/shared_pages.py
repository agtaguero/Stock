"""Validate the same primary desktop throughout three controlled peer starts and exits."""

import argparse
import csv
import io
import json
from pathlib import Path
from typing import TextIO

METRICS = ("pss", "anon", "file", "shmem", "rss", "private", "shared")
INDEX = ("phase", "other", "second", "ready_ms", "actual_ms")


def check(valid: bool):
    if not valid:
        raise ValueError("inconsistent paired desktop counters")


def report(rows: list[dict]) -> dict:
    check(len(rows) == 15 and all(type(row) is dict for row in rows))
    check(rows[-1] == dict(closed=True, instances=4, processes=7))
    check(
        rows[-1]["closed"] is True
        and all(type(rows[-1][k]) is int for k in ("instances", "processes"))
    )
    last = -1
    for i, r in enumerate(rows[:-1]):
        check(set(r) == {*METRICS, *INDEX})
        check(all(type(v) is int and 0 <= v < 2**32 for k, v in r.items() if k != "other"))
        check(r["phase"] == i // 2 and r["second"] == 5 + 5 * (i % 2))
        check(r["other"] is (r["phase"] % 2 == 1))
        check(abs(r["actual_ms"] - r["ready_ms"] - 1000 * r["second"]) <= 800)
        if i % 2:
            check(r["ready_ms"] == rows[i - 1]["ready_ms"])
        else:
            check(r["ready_ms"] > last)
        check(0 < r["private"] <= r["pss"] <= r["rss"] == r["private"] + r["shared"])
        check(abs(r["pss"] - sum(r[k] for k in ("anon", "file", "shmem"))) <= 21)
        last = r["actual_ms"]
    changes = []
    for i in range(2, len(rows) - 1):
        r, prev = rows[i], rows[i - 2]
        changes.append(
            dict(
                phase=r["phase"],
                second=r["second"],
                other=r["other"],
                delta_kib={k: r[k] - prev[k] for k in METRICS},
            )
        )
    return dict(completed=True, points=14, changes=changes, elapsed_ms=last)


def read(p: Path):
    return [json.loads(s) for s in p.read_bytes().splitlines()]


def export(root: Path, output: TextIO):
    rows = read(root / "shared-pages.jsonl")
    check(report(rows) == json.loads((root / "shared-pages.json").read_bytes()))
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow([*INDEX, *(k + "_kib" for k in METRICS)])
    for row in rows[:-1]:
        writer.writerow([row[k] for k in (*INDEX, *METRICS)])


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--csv", type=Path)
    args = p.parse_args()
    try:
        result = report(read(args.folder / "shared-pages.jsonl"))
        if args.csv:
            out = io.StringIO(newline="")
            export(args.folder, out)
            with args.csv.open("x", encoding="utf-8", newline="") as file:
                file.write(out.getvalue())
        print(json.dumps(result, indent=2))
    except (TypeError, ValueError, OSError) as e:
        p.error(str(e))
