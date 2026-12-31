"""Recheck the cost of initializing request schemas using two fixed revisions."""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

from .startup_report import BASE, PAIR, PILOT, ROUNDS, counters, distribution, parse, require

PINS = {
    "before": "7641fc5dbc6f3b567aad11a6c9f3eba9308cea09",
    "after": "fee7f151c2b7cbce4642fa70bf501db2c5bd9c38",
}
BODIES = ("firstBodies", "secondBodies")
PHASES = BASE + PILOT + PAIR + BODIES
TRACKS = {
    "start": BASE,
    "firstPilot": PILOT[:1],
    "firstPair": PAIR[:1],
    "firstBodies": BODIES[:1],
    "secondBodies": BODIES[1:],
    "throughBodies": PHASES[:-1],
}


def sequence():
    for i in range(ROUNDS):
        for name in tuple(PINS) if i % 4 in (0, 3) else tuple(PINS)[::-1]:
            yield i + 1, name


def one(directory: Path) -> dict:
    script = Path(__file__).with_name("startup_desktop.py").resolve()
    result = subprocess.run(
        [sys.executable, "-I", str(script), "--trial", "--pilot", "--audit", "--commands"],
        cwd=directory,
        capture_output=True,
        timeout=45,
    )
    require(result.returncode == 0 and not result.stderr)
    return json.loads(result.stdout)


def run(root: Path) -> dict:
    locks = set()
    for name, expected in PINS.items():
        path = root / name
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=path, text=True).strip()
        require(sha == expected)
        locks.add((path / "uv.lock").read_bytes())
    require(len(locks) == 1)
    harness = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    warm = {name: one(root / name) for name in PINS}
    rows = [{"round": i, "arm": name, "data": one(root / name)} for i, name in sequence()]
    record = {"commits": PINS, "harness": harness, "warm": warm, "samples": rows}
    report(record)
    return record


def verify(data, arm):
    keys = {*PHASES, "firstBodiesWarnings", "secondBodiesWarnings"}
    require(type(data) is dict and data.keys() == keys)
    for k in PHASES:
        require(type(data[k]) is list and len(data[k]) == 2)
        counters(data[k])
    for kind in BODIES:
        count = data[kind + "Warnings"]
        expected = 10 if arm == "before" and kind == "firstBodies" else 0
        require(type(count) is int and count == expected)


def report(record: dict) -> dict:
    require(type(record) is dict and record.keys() == {"commits", "harness", "warm", "samples"})
    require(record["commits"] == PINS)
    require(
        type(record["harness"]) is str
        and re.fullmatch(r"[a-f0-9]{40}", record["harness"]) is not None
    )
    require(type(record["warm"]) is dict and record["warm"].keys() == PINS.keys())
    for name in PINS:
        verify(record["warm"][name], name)
    arms: dict[str, list] = {k: [] for k in PINS}
    rows = record["samples"]
    require(type(rows) is list and len(rows) == ROUNDS * 2)
    for (i, arm), row in zip(sequence(), rows, strict=True):
        require(type(row) is dict and row.keys() == {"round", "arm", "data"})
        require(type(row["round"]) is int and row["round"] == i and row["arm"] == arm)
        verify(row["data"], arm)
        arms[arm].append(row["data"])
    result = {}
    for c, clock in enumerate(("wallUs", "cpuUs")):
        table = {}
        for label, phases in TRACKS.items():
            a, b = [
                [sum(row[key][c] for key in phases) for row in samples] for samples in arms.values()
            ]
            diff = [y - x for x, y in zip(a, b, strict=True)]
            table[label] = {
                "before": distribution(a),
                "after": distribution(b),
                "paired": distribution(diff),
                "faster": sum(d < 0 for d in diff),
            }
        result[clock] = table
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--measure", type=Path)
    modes.add_argument("--replay", type=Path)
    args = parser.parse_args()
    data = run(args.measure.resolve()) if args.measure else report(parse(args.replay))
    print(json.dumps(data, separators=(",", ":")))
