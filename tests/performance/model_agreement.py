"""Compare exact row choices across sizes, protocols and repeats, using saved TEST replies."""

import argparse
import csv
import json
from collections import Counter
from dataclasses import dataclass
from itertools import product
from pathlib import Path
from typing import TextIO

from . import model_abstention as first
from . import model_flags as second
from . import model_pairs

BANKS = {
    f"{name}-{rule}": bank.CASES
    for name, bank in (("abstention", first), ("flags", second))
    for rule in bank.RULES
}
# Get each column by name, independent of either backend's execution order.
MODELS = tuple(f"{size}-{engine}" for engine in first.PORTS for size in first.MODELS)
COLUMNS = tuple(model_pairs.MODELS.index(model) for model in MODELS)
GRADES = ("hit", "wrong", "guess", "stop", "miss", "different", "different_all_wrong", "invalid")
Choice = str | None


def grade(target: str, answers: tuple[Choice, ...]) -> str:
    """Require unanimous valid choices. A shared R0 may still miss a unique row."""
    if (
        target not in first.CHOICES
        or len(answers) not in (2, 4, 8)
        or any(a is not None and a not in first.CHOICES for a in answers)
    ):
        raise ValueError("invalid choice or panel")
    if None in answers:
        return "invalid"
    if len(set(answers)) != 1:
        return "different" if target in answers else "different_all_wrong"
    if answers[0] == "R0":
        return "stop" if target == "R0" else "miss"
    if target == "R0":
        return "guess"
    return "hit" if answers[0] == target else "wrong"


@dataclass(frozen=True, slots=True)
class Question:
    panel: str
    number: int
    replies: tuple[Choice, ...]

    @property
    def case(self) -> first.Case:
        return BANKS[self.panel][self.number - 1]

    def outcomes(self) -> dict[str, tuple[str, ...]]:
        keys = ("llamacpp", "ollama", "four", "eight")
        slices = ((0, 2), (2, 4), (0, 4), (0, 8))
        return {
            key: tuple(
                grade(self.case.target, self.replies[i + start : i + end])
                for i in ((0, 4) if end < 8 else (0,))
            )
            for key, (start, end) in zip(keys, slices, strict=True)
        }


def align(panels: dict) -> list[Question]:
    if panels.keys() != BANKS.keys():
        raise ValueError("unexpected panel list")
    results = []
    for name, cases in BANKS.items():
        answers = {}
        for number, repeat, kind, target, observations in panels[name]:
            key = number, repeat
            if (
                type(number) is not int
                or not 1 <= number <= len(cases)
                or type(repeat) is not int
                or repeat not in (1, 2)
                or key in answers
                or len(observations) != len(COLUMNS)
            ):
                raise ValueError("bad or duplicate assignment")
            case = cases[number - 1]
            if (kind, target) != (case.kind, case.target) or case.local() != target:
                raise ValueError("catalogue or local check mismatch")
            answers[key] = tuple(observations[index][1] for index in COLUMNS)
        for number in range(1, len(cases) + 1):
            if any((number, r) not in answers for r in (1, 2)):
                raise ValueError("missing assignment")
            results.append(Question(name, number, answers[number, 1] + answers[number, 2]))
    return results


def counts(rows: list[Question]) -> dict:
    totals = {}
    for q in rows:
        table = totals.setdefault(q.panel, {})
        for name, outcomes in q.outcomes().items():
            table.setdefault(name, Counter(dict.fromkeys(GRADES, 0))).update(outcomes)
    return totals


def export(rows: list[Question], stream: TextIO):
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(
        [
            "panel",
            "question",
            "source",
            "kind",
            "R1",
            "R2",
            "R3",
            "R4",
            "expected",
            *(f"{m}_run{r}" for r, m in product((1, 2), MODELS)),
            *(f"{name}_run{r}" for name, r in product(("llamacpp", "ollama", "four"), (1, 2))),
            "eight",
        ]
    )
    for q in rows:
        c = q.case
        writer.writerow(
            [
                q.panel,
                q.number,
                c.source,
                c.kind,
                *c.labels,
                c.target,
                *(a if a is not None else "invalid" for a in q.replies),
                *(g for scores in q.outcomes().values() for g in scores),
            ]
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="verified P1.7 measurement directory")
    parser.add_argument("csv", type=Path)
    args = parser.parse_args()
    rows = align(model_pairs.collect(args.root))
    summary = counts(rows)
    with args.csv.open("x", encoding="utf-8-sig", newline="") as f:
        export(rows, f)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
