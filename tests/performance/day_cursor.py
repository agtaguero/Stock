"""Validate the isolated daily-chart runs and summarize one machine in microseconds."""

import argparse
import json
import re
from pathlib import Path
from statistics import median

PAIRS = 8
COUNT = 116
DIGEST = {
    "before": "e9634d9827dc4bbab97f97b5a8d042029a14ea9c91f1cf1477ded395b8e9178e",
    "after": "5ecfff3be470ee0746181a51dfe9f4fb62acd663c6078b878c7e85647a945386",
}
MODES = ("key", "pointer")


def check(value: bool):
    if not value:
        raise ValueError("日线光标的版本、顺序、计数或耗时有误")


def read(path: Path):
    def unique(items):
        result = dict(items)
        check(len(result) == len(items))
        return result

    check(path.stat().st_size <= 160000)
    return [json.loads(line, object_pairs_hook=unique) for line in path.read_bytes().splitlines()]


def describe(data: list[int]):
    check(len(data) == COUNT * PAIRS)
    return {
        "median": median(data),
        "p95": sorted(data)[(95 * len(data) - 1) // 100],
        "max": max(data),
        "over32": sum(t > 32000 for t in data),
    }


def compare(before: list[list[int]], after: list[list[int]]):
    a = describe([t for row in before for t in row])
    b = describe([t for row in after for t in row])
    delta = [median(y) - median(x) for x, y in zip(before, after, strict=True)]
    faster = sum(d < 0 for d in delta)
    return {
        "before": a,
        "after": b,
        "pairs": delta,
        "median_delta": median(delta),
        "faster": faster,
    }


def analyze(records: list) -> dict:
    check(type(records) is list and len(records) == PAIRS * 2 + 2)
    check(all(type(r) is dict for r in records))
    start, last = records[0], records[-1]
    check(
        start.keys() == {"commit", "pairs"}
        and type(start["pairs"]) is int
        and start["pairs"] == PAIRS
    )
    check(
        type(start["commit"]) is str and re.fullmatch("[a-f0-9]{40}", start["commit"]) is not None
    )
    check(last == {"completed": 2 * PAIRS} and type(last["completed"]) is int)
    samples: dict[str, list[dict[str, list[list[int]]]]] = {k: [] for k in DIGEST}
    for i, row in enumerate(records[1:-1]):
        pair = i // 2 + 1
        order = ("after", "before") if pair % 4 in (2, 3) else ("before", "after")
        label = order[i % 2]
        check(row.keys() == {"variant", "pair", "digest", "order", "requests", "samples"})
        check(row["variant"] == label and row["digest"] == DIGEST[label])
        check(type(row["pair"]) is int and row["pair"] == pair)
        check(type(row["requests"]) is int and row["requests"] == 1)
        check(row["order"] == list(MODES if pair % 2 else reversed(MODES)))
        events = row["samples"]
        check(type(events) is dict and events.keys() == set(MODES))
        for points in events.values():
            check(type(points) is list and len(points) == COUNT)
            for p in points:
                check(
                    type(p) is list
                    and len(p) == 2
                    and all(type(n) is int for n in p)
                    and 0 <= p[0] <= p[1] <= 2**53 - 1
                )
        samples[label].append(events)
    report = {}
    for mode in MODES:
        values = {}
        for j, clock in enumerate(("dom", "frame")):
            args = [
                [[point[j] for point in run[mode]] for run in samples[label]]
                for label in ("before", "after")
            ]
            values[clock] = compare(*args)
        dom = values["dom"]
        values["met"] = dom["faster"] >= 6 and dom["after"]["p95"] - dom["before"]["p95"] <= 1000
        report[mode] = values
    return {"commit": start["commit"], "microseconds": report}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("trace", type=Path)
    print(json.dumps(analyze(read(cli.parse_args().trace))))
