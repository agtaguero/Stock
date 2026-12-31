"""Recompute daily CSV timings from the two P1.9 crossover trials."""

import json
from collections import defaultdict
from functools import cache
from pathlib import Path

from .daily_parse import CASES, fixture
from .inputs_p19 import number, require, stats, unique

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
FILENAMES = ("parse-alone.json", "parse-concurrent.json")
READERS = ("previous", "current")
TIMES = ("cpu_us", "elapsed_us")


@cache
def _expected_size(case: str) -> int:
    return len(fixture(case))


def summarize(data: dict) -> dict:
    """Check the experiment order and schema before using any counters."""
    require(type(data) is dict and data.keys() == {"rows", "bytes", "trials"})
    require(number(data["rows"]) == 20_000)
    sizes = data["bytes"]
    require(type(sizes) is dict and set(sizes) == set(CASES))
    for case in CASES:
        require(number(sizes[case]) == _expected_size(case))
    rows: list[dict] = data["trials"]
    require(type(rows) is list and len(rows) == 192)
    expected = (
        (case, reader)
        for i in range(12)
        for case in (CASES if i % 2 == 0 else CASES[::-1])
        for order in [READERS if i % 2 == 0 else READERS[::-1]]
        for reader in order + order[::-1]
    )
    grouped: dict[tuple[str, str, str], list[int]] = defaultdict(list)
    for row, (case, reader) in zip(rows, expected, strict=True):
        require(type(row) is dict and row.keys() == {"source", "name", *TIMES})
        require((row["source"], row["name"]) == (case, reader))
        for key in TIMES:
            grouped[case, reader, key].append(number(row[key], 1))
    output = {}
    for case in CASES:
        measures = {}
        for key in TIMES:
            by_reader = {}
            for reader in READERS:
                samples = grouped[case, reader, key]
                require(len(samples) == 24)
                by_reader[reader] = stats(samples)
            measures[key] = by_reader
        output[case] = measures
    return output


def results() -> dict:
    return {
        name: summarize(json.loads((ROOT / name).read_bytes(), object_pairs_hook=unique))
        for name in FILENAMES
    }


if __name__ == "__main__":
    for source, cases in results().items():
        print(source, "P1.8 → P1.9, median [ms]")
        for case, metrics in cases.items():
            print(case, end="")
            for unit, readings in metrics.items():
                base, changed = (readings[k]["median"] for k in READERS)
                print(
                    f"  {unit[:-3]} {base / 1000:.2f} → {changed / 1000:.2f} ({(changed - base) / base:+.1%})",
                    end="",
                )
            print()
