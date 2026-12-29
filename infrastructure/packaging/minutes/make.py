"""Assemble one offline minute file checker. No runtime data or access to providers."""

import argparse
from pathlib import Path

from infrastructure.packaging.standalone import calendar, standalone
from services.market.instruments import ENDS, STARTS, hhmmss

ROOT = Path(__file__).parent


def reference() -> dict:
    return {
        **calendar(),
        "pairs": [
            (hhmmss(start)[:5], hhmmss(end)[:5]) for start, end in zip(STARTS, ENDS, strict=True)
        ],
    }


def assemble() -> str:
    return standalone(ROOT, "minutes.html", reference())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.output.open("x", encoding="utf-8", newline="\n") as dest:
        dest.write(assemble())
