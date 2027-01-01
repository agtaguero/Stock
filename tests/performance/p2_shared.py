"""Compare the two pre-registered B-POOL schedules with one shared print budget."""

import argparse
import json
from collections import Counter
from hashlib import sha256
from itertools import product
from pathlib import Path
from typing import cast

from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import CHANNELS, WAITS, Channel
from services.simulation.p2_shared import Tie, inputs, replay

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p2"
INPUT = ROOT / "shared-input.json"
REPORT = ROOT / "shared-checks.json"


def digest(value) -> str:
    return sha256(
        json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()
    ).hexdigest()


def cases():
    for capital, minutes, via in product(CAPITALS, WAITS, CHANNELS):
        if minutes or via == "both":
            yield capital, minutes, cast(Channel, via)


def describe(trace: dict) -> dict:
    outcome = Counter(o["outcome"] for o in trace["orders"])
    return dict(
        total=len(trace["rows"]),
        cash=outcome["cash"],
        shares=outcome["shares"],
        filled=sum(o["filled"] > 0 for o in trace["orders"]),
        pending=sum(o["pending"] for o in trace["orders"]),
        profit=trace["profit"],
        fee=trace["fees"],
        trace=digest(trace),
    )


def run() -> dict:
    paths = []
    for capital, minutes, via in cases():
        data = [
            describe(replay(capital, minutes, via, cast(Tie, priority)))
            for priority in ("A1", "B1")
        ]
        paths.append(
            dict(
                capital=capital,
                minutes=minutes,
                via=via,
                paths=data,
                difference=data[1]["profit"] - data[0]["profit"],
            )
        )
    totals = [
        {
            k: sum(item["paths"][i][k] for item in paths)
            for k in ("total", "cash", "shares", "filled", "pending")
        }
        for i in range(2)
    ]
    return dict(
        inputs=digest(inputs()),
        changed=sum(v["difference"] != 0 for v in paths),
        totals=totals,
        cases=paths,
    )


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    save = cli.parse_args().write
    aggregate = run()
    for path, value in ((INPUT, inputs()), (REPORT, aggregate)):
        body = (json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n").encode()
        if save:
            path.write_bytes(body)
        if path.read_bytes() != body:
            raise ValueError("复算与登记结果不同")
    print(len(aggregate["cases"]), "pairs", aggregate["changed"], "changed", aggregate["totals"])


if __name__ == "__main__":
    main()
