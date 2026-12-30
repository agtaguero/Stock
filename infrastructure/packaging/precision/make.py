"""Package the two-source display check with the desktop calendar. No provider connection."""

import argparse
from pathlib import Path

from infrastructure.packaging.standalone import calendar, standalone

ROOT = Path(__file__).parent


def assemble() -> str:
    return standalone(ROOT, "precision.html", calendar())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.output.open("x", encoding="utf-8", newline="\n") as dest:
        dest.write(assemble())
