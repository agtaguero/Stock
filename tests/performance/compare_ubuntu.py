"""Recheck the two independent Ubuntu trials; reject mixed clocks or incomplete output."""

import argparse
import json
from collections.abc import Iterator
from pathlib import Path
from statistics import median

MODES = ("native", "inline")
FIELDS = ("input_us", "read_us", "after_us", "first_us", "last_us")
type Step = tuple[int, str, int, str]


def plan(trial: int) -> Iterator[Step]:
    if trial not in (1, 2):
        raise ValueError("unknown trial")
    for mode in MODES if trial == 1 else reversed(MODES):
        for pair in range(13):
            order = "AB" if (pair % 4 in (0, 1)) == (trial == 1) else "BA"
            for arm in order:
                yield trial, mode, pair, arm


def check(step: Step, row: dict) -> None:
    fields = {"id", "clicks", *FIELDS}
    if (
        not isinstance(row, dict)
        or set(row) != fields
        or row["id"] != list(step)
        or any(type(x) is not type(y) for x, y in zip(row["id"], step, strict=True))
    ):
        raise ValueError("invalid columns or trial order")
    buttons = row["clicks"]
    if (
        not isinstance(buttons, list)
        or len(buttons) != (2 if step[1] == "native" else 0)
        or any(type(x) is not int or x not in (1, 2) for x in buttons)
    ):
        raise ValueError("missing picker confirmations")
    if any(type(row[k]) is not int or not 0 < row[k] < 120_000_000 for k in FIELDS):
        raise ValueError("invalid timing")
    if row["first_us"] != row["read_us"] + row["after_us"]:
        raise ValueError("timing segments do not add up")


def verify(trial: int, lines: list[str]) -> dict:
    pairs = {mode: {"A": [], "B": []} for mode in MODES}
    warm = []
    for step, line in zip(plan(trial), lines, strict=True):
        row = json.loads(line)
        check(step, row)
        _, mode, pair, arm = step
        if pair:
            pairs[mode][arm].append(row)
        else:
            warm.append(row)
    result: dict = {"warm": warm}
    for mode, arms in pairs.items():
        metrics: dict = {}
        for field in FIELDS:
            a = [x[field] for x in arms["A"]]
            b = [x[field] for x in arms["B"]]
            diff = [y - x for x, y in zip(a, b, strict=True)]
            metrics[field] = {
                "a": [median(a), max(a)],
                "b": [median(b), max(b)],
                "delta": median(diff),
                "lower": sum(x < 0 for x in diff),
                "tied": diff.count(0),
                "higher": sum(x > 0 for x in diff),
            }
        metrics["second_clicks"] = {
            k: sum(row["clicks"].count(2) for row in group) for k, group in arms.items()
        }
        result[mode] = metrics
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("trial", type=int, choices=(1, 2))
    cli.add_argument("file", type=Path)
    args = cli.parse_args()
    print(json.dumps(verify(args.trial, args.file.read_text().splitlines()), indent=2))
