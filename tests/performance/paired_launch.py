"""Account for every launch in a balanced two-application restart comparison."""

import argparse
import json
from pathlib import Path
from statistics import median

from .http_mix import Record, summarize

FIELDS = ("load", "welcome", "search", "total")
VALUES = {"kind", "arm", "pair", *(key + "_us" for key in FIELDS)}


def read_records(path: Path) -> list[Record]:
    def unique(pairs):
        data = dict(pairs)
        if len(data) != len(pairs):
            raise ValueError("duplicate launch field")
        return data

    if path.stat().st_size > 512 * 1024:
        raise ValueError("oversized launch log")
    return [json.loads(line, object_pairs_hook=unique) for line in path.read_bytes().splitlines()]


def analyze(rows: list[Record]) -> Record:
    if (
        type(rows) is not list
        or len(rows) < 2
        or any(type(row) is not dict for row in rows)
        or rows[0].keys() != {"kind", "pairs"}
        or rows[-1].keys() != {"kind", "pairs"}
        or rows[0]["kind"] != "start"
        or rows[-1]["kind"] != "end"
    ):
        raise ValueError("missing launch pair boundary")
    pairs = rows[0]["pairs"]
    if (
        type(pairs) is not int
        or not 4 <= pairs <= 1000
        or pairs % 4
        or type(rows[-1].get("pairs")) is not int
        or rows[-1]["pairs"] != pairs
        or len(rows) != 2 * pairs + 4
    ):
        raise ValueError("invalid number of launches")
    init = {}
    all_times = []
    differences = []
    over = {"a": 0, "b": 0}
    for pair in range(pairs + 1):
        order = "ab" if not pair else ("ab", "ba", "ba", "ab")[(pair - 1) % 4]
        durations = {}
        for i, arm in enumerate(order):
            row = rows[1 + 2 * pair + i]
            if (
                row.keys() != VALUES
                or row["kind"] != ("launch" if pair else "init")
                or row["arm"] != arm
                or type(row["pair"]) is not int
                or row["pair"] != pair
            ):
                raise ValueError("wrong build order or unsuccessful attempt")
            values = {name: row[name + "_us"] for name in FIELDS}
            if (
                not all(type(v) is int and 0 < v <= 180_000_000 for v in values.values())
                or sum(values.values()) != 2 * values["total"]
            ):
                raise ValueError("inconsistent clocks")
            durations[arm] = values["total"]
            if pair:
                over[arm] += int(values["total"] > 5000000)
                all_times.extend(
                    dict(name=arm + "." + key, status="ok", ms=v / 1000)
                    for key, v in values.items()
                )
            else:
                init[arm] = values["total"] / 1000
        if pair:
            differences.append((durations["b"] - durations["a"]) / 1000)
    return dict(
        completed=pairs >= 100,
        pairs=pairs,
        initial_ms=init,
        summary=summarize(all_times),
        over_5s=over,
        b_faster=sum(v < 0 for v in differences),
        b_slower=sum(v > 0 for v in differences),
        paired_median_ms=median(differences),
        by_order_ms={
            order: median(
                v for i, v in enumerate(differences) if ("ab", "ba", "ba", "ab")[i % 4] == order
            )
            for order in ("ab", "ba")
        },
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    result = analyze(read_records(parser.parse_args().input))
    print(json.dumps(result, indent=2, allow_nan=False))
    if not result["completed"]:
        raise SystemExit(1)
