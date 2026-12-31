"""Two separate pinned studies of first use, with identical lifecycle counters."""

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
PILOT_PINS = {
    "before": "d29fb5f5413dd78abb0febf1aef313d2efbe5403",
    "after": "fd88c88aa91cd5effbae62630109950302efdbc8",
}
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


def run(root: Path, *, pilot: bool = False) -> dict:
    pins = PILOT_PINS if pilot else PINS
    locks = set()
    for name, expected in pins.items():
        path = root / name
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=path, text=True).strip()
        require(sha == expected)
        locks.add((path / "uv.lock").read_bytes())
    require(len(locks) == 1)
    harness = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    warm = {name: one(root / name) for name in pins}
    rows = [{"round": i, "arm": name, "data": one(root / name)} for i, name in sequence()]
    record = {"commits": pins, "harness": harness, "warm": warm, "samples": rows}
    report(record, pilot=pilot)
    return record


def verify(data, arm, pilot=False):
    keys = {*PHASES, "firstBodiesWarnings", "secondBodiesWarnings"}
    require(type(data) is dict and data.keys() == keys)
    for k in PHASES:
        require(type(data[k]) is list and len(data[k]) == 2)
        counters(data[k])
    for kind in BODIES:
        count = data[kind + "Warnings"]
        expected = 10 if not pilot and arm == "before" and kind == "firstBodies" else 0
        require(type(count) is int and count == expected)


def report(record: dict, *, pilot: bool = False) -> dict:
    pins = PILOT_PINS if pilot else PINS
    require(type(record) is dict and record.keys() == {"commits", "harness", "warm", "samples"})
    require(record["commits"] == pins)
    require(
        type(record["harness"]) is str
        and re.fullmatch(r"[a-f0-9]{40}", record["harness"]) is not None
    )
    require(type(record["warm"]) is dict and record["warm"].keys() == pins.keys())
    for name in pins:
        verify(record["warm"][name], name, pilot)
    arms: dict[str, list] = {k: [] for k in pins}
    rows = record["samples"]
    require(type(rows) is list and len(rows) == ROUNDS * 2)
    for (i, arm), row in zip(sequence(), rows, strict=True):
        require(type(row) is dict and row.keys() == {"round", "arm", "data"})
        require(type(row["round"]) is int and row["round"] == i and row["arm"] == arm)
        verify(row["data"], arm, pilot)
        arms[arm].append(row["data"])
    result = {}
    for c, clock in enumerate(("wallUs", "cpuUs")):
        table = {}
        tracks = dict(TRACKS)
        if pilot:
            tracks.update(throughPilot=BASE + PILOT[:1], secondPilot=PILOT[1:])
        for label, phases in tracks.items():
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
    parser.add_argument(
        "--experiment", choices=("request-bodies", "pilot-start"), default="request-bodies"
    )
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--measure", type=Path)
    modes.add_argument("--replay", type=Path)
    args = parser.parse_args()
    pilot = args.experiment == "pilot-start"
    data = (
        run(args.measure.resolve(), pilot=pilot)
        if args.measure
        else report(parse(args.replay), pilot=pilot)
    )
    print(json.dumps(data, separators=(",", ":")))
