"""Time to usable manual query, distinct from completion of the demo data read."""

import argparse
import json
import re
from pathlib import Path
from statistics import median

from .render_entry import PAIRS

CLOCKS = ("load", "click", "input", "welcome")


def check(condition: bool):
    if not condition:
        raise ValueError("行情打开时间、顺序或版本有误")


def read(path: Path) -> list:
    def unique(items):
        obj = dict(items)
        check(len(items) == len(obj))
        return obj

    check(path.stat().st_size <= 32768)
    return [json.loads(line, object_pairs_hook=unique) for line in path.read_bytes().splitlines()]


def describe(data: list[int]):
    check(len(data) == PAIRS)
    return {"median": median(data), "p95": sorted(data)[(95 * PAIRS - 1) // 100], "max": max(data)}


def analyze(data: list) -> dict:
    check(type(data) is list and len(data) == PAIRS * 2 + 4)
    check(all(type(row) is dict for row in data))
    h = data[0]
    check(h.keys() == {"kind", "commit", "pairs"} and h["kind"] == "header")
    check(type(h["commit"]) is str and re.fullmatch("[0-9a-f]{40}", h["commit"]) is not None)
    check(type(h["pairs"]) is int and h["pairs"] == PAIRS)
    check(data[-1] == {"kind": "end", "pairs": PAIRS} and type(data[-1]["pairs"]) is int)
    samples: dict[str, list[dict]] = {"a": [], "b": []}
    for i, row in enumerate(data[1:-1]):
        pair, side = divmod(i, 2)
        order = "ab" if pair % 4 in (0, 1) else "ba"
        check(row.keys() == {"kind", "pair", "arm", *CLOCKS})
        check(row["kind"] == ("launch" if pair else "init") and row["arm"] == order[side])
        check(type(row["pair"]) is int and row["pair"] == pair)
        check(all(type(row[k]) is int and 0 < row[k] <= 60_000_000 for k in CLOCKS))
        check(row["load"] < row["click"] < row["input"] and row["load"] < row["welcome"])
        check(row["arm"] == "b" or row["welcome"] < row["click"])
        samples[row["arm"]].append(row)
    initial = {k: v[0] for k, v in samples.items()}
    metrics = {}
    for clock in CLOCKS:
        a, b = ([r[clock] for r in v[1:]] for v in samples.values())
        delta = [y - x for x, y in zip(a, b, strict=True)]
        metrics[clock] = dict(
            a=describe(a), b=describe(b), paired=describe(delta), faster=sum(x < 0 for x in delta)
        )
    return {
        "commit": h["commit"],
        "initial": initial,
        "microseconds": metrics,
        "typedBeforeWelcome": sum(r["input"] < r["welcome"] for r in samples["b"][1:]),
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("input", type=Path)
    print(json.dumps(analyze(read(cli.parse_args().input)), indent=2))
