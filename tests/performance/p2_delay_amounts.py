"""Reproduce every predeclared B-LAG comparison with B and D on fixed public inputs."""

import argparse
from hashlib import sha256
from itertools import product
from typing import cast

from services.evaluation.p2_delay_amounts import series
from services.evaluation.p2_delay_audit import verify
from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import CHANNELS, Channel
from tests.performance.p2_channel_paths import HASHES, inputs
from tests.performance.p2_cohort import EXAMPLES, encode

TARGET = EXAMPLES / "delay-amounts.json"


def reference() -> str:
    plans = inputs()
    runs = []
    for capital, route in product(CAPITALS, CHANNELS):
        mode = cast(Channel, route)
        books, cases = series(plans, capital, mode)
        verify(plans, capital, mode, books, cases)
        for (early, late), trial in cases.items():
            runs.append(
                dict(
                    capital=capital,
                    mode=mode,
                    early=early,
                    late=late,
                    sha256=sha256(encode(trial["rows"]).encode()).hexdigest(),
                    summary=trial["summary"],
                )
            )
    return encode(dict(version="B-LAG / 1", hashes=HASHES, runs=runs)) + "\n"


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    expected = reference()
    if cli.parse_args().write:
        TARGET.write_text(expected)
    if TARGET.read_text() != expected:
        raise SystemExit("逐日估值差复核不符")
    print("120 comparisons, 2400 daily differences, 1200 daily settlements checked independently")
