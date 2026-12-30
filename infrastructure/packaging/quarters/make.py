"""Build the local cumulative-to-quarter comparison with a pinned inline script."""

import argparse
from pathlib import Path

from infrastructure.packaging.standalone import standalone


def assemble() -> str:
    return standalone(Path(__file__).parent, "quarters.html", {})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.output.open("x", encoding="utf-8", newline="\n") as dest:
        dest.write(assemble())
