"""Bind the two offline implementations to the registered observations and anonymous notes."""

import argparse
from hashlib import sha256
from itertools import product
from typing import cast

from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import CHANNELS, WAITS, Channel
from services.simulation.p2_read_times import read_views, trial
from tests.performance.p2_channel_paths import HASHES
from tests.performance.p2_cohort import EXAMPLES, encode

TARGET = EXAMPLES / "read-times.json"
PIN = (*HASHES, "5a2ac6d61e2c97060dffdf7668fe22885e1ac78269cccc5ea2e529a77421090f")


def sample():
    data = [(EXAMPLES / f"cohort-{name}.csv").read_bytes() for name in ("plans", "prints", "views")]
    if tuple(sha256(raw).hexdigest() for raw in data) != PIN:
        raise ValueError("三份材料与预登记不符")
    return data


def reference() -> str:
    items = read_views(*sample())
    results = []
    for capital, source, wait in product(CAPITALS, CHANNELS, WAITS[1:]):
        value = trial(items, capital, wait, cast(Channel, source))
        rows = value.pop("rows")
        results.append(
            dict(
                capital=capital,
                source=source,
                wait=wait,
                sha256=sha256(encode(rows).encode()).hexdigest(),
                **value,
            )
        )
    return encode(dict(version="B-LAG / 1", hashes=PIN, runs=results)) + "\n"


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    expected = reference()
    if cli.parse_args().write:
        TARGET.write_text(expected)
    if TARGET.read_text() != expected:
        raise SystemExit("查看手记复算差异")
    print("48 comparisons, 960 plans, 1920 daily outcomes verified")
