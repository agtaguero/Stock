"""Reproduce time matches only from the four registered synthetic tables."""

import argparse
from hashlib import sha256
from itertools import product
from typing import cast

from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import CHANNELS, WAITS, Channel
from services.simulation.p2_personal_actions import compare_actions, read_actions
from tests.performance.p2_cohort import EXAMPLES, encode
from tests.performance.p2_read_times import PIN, sample

TARGET = EXAMPLES / "personal-actions.json"
HASHES = (*PIN, "61bb410e8a38083b60e501ed9fbbd7d82d060953cf19e772ef1d1c311786457a")


def data() -> list[bytes]:
    raw = (EXAMPLES / "cohort-actions.csv").read_bytes()
    if sha256(raw).hexdigest() != HASHES[-1]:
        raise ValueError("本人自记合成例与事前登记不符")
    return [*sample(), raw]


def reference() -> str:
    items = read_actions(*data())
    runs = []
    for capital, source, wait in product(CAPITALS, CHANNELS, WAITS[1:]):
        value = compare_actions(items, capital, wait, cast(Channel, source))
        runs.append(
            dict(
                capital=capital,
                source=source,
                wait=wait,
                sha256=sha256(encode(value["rows"]).encode()).hexdigest(),
                summary=value["summary"],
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
        raise SystemExit("本人自记合成例复算差异")
    print("48 action reviews, 960 per-plan decisions, 144 scopes verified")
