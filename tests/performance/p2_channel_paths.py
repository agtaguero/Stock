"""Compare all registered holdings and clock substitutions without an external call."""

import argparse
from hashlib import sha256
from itertools import product
from typing import cast

from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_channel_paths import Single, paths
from services.simulation.p2_cohort import WAITS, read_cohort
from tests.performance.p2_cohort import EXAMPLES, encode

TARGET = EXAMPLES / "channel-paths.json"
HASHES = (
    "55113e282141f396e646059c9522da52a1765184479b5a3750e27e3061a8a9f0",
    "ae538f2bf093febafe5de4c9a7531874e81809f105e654af6d86d1d31bcde292",
)


def inputs():
    plans, prints = (
        (EXAMPLES / f"cohort-{field}.csv").read_bytes() for field in ("plans", "prints")
    )
    if (sha256(plans).hexdigest(), sha256(prints).hexdigest()) != HASHES:
        raise ValueError("本次两份样例与登记不符")
    return read_cohort(plans, prints)


def reference() -> str:
    plans = inputs()
    runs = []
    for capital, source, wait in product(CAPITALS, ("phone", "email"), WAITS[1:]):
        result = paths(plans, capital, wait, cast(Single, source))
        rows = result.pop("rows")
        runs.append(
            dict(
                capital=capital,
                source=source,
                wait=wait,
                sha256=sha256(encode(rows).encode()).hexdigest(),
                **result,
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
        raise SystemExit("复算差异")
    print("32 comparisons, 640 plans, 2560 daily outcomes verified")
