"""Replay the AI13 denominators on two fixed, disjoint TEST panels. No model access."""

import argparse
import csv
from dataclasses import dataclass
from itertools import product
from pathlib import Path
from typing import TextIO

from . import model_abstention as direct
from . import model_abstention_report as first
from . import model_flags as flags
from . import model_flags_report as second
from .offline_page import with_data

MODELS = tuple(f"{size}-{engine}" for size, engine in product(direct.MODELS, direct.PORTS))
# Change only the model size or the local protocol for each comparison.
PAIRS = ((0, 2), (1, 3), (0, 1), (2, 3))
LIMITS = (0, 1000, 2000, 5000, None)
TEMPLATE = Path(__file__).with_name("model-pairs.html")


@dataclass(frozen=True, slots=True)
class Answer:
    elapsed: int | None
    correct: bool | None

    def __post_init__(self):
        if self.elapsed is None:
            if self.correct is not None:
                raise ValueError("cannot grade an absent response")
        elif type(self.elapsed) is not int or self.elapsed < 0:
            raise ValueError("bad elapsed milliseconds")
        if self.correct is not None and type(self.correct) is not bool:
            raise ValueError("bad grade")

    def status(self, limit: int | None) -> str:
        if self.elapsed is None:
            return "missing"
        if self.correct is None:
            return "invalid"
        return "late" if limit is not None and self.elapsed > limit else "on_time"


@dataclass(frozen=True, slots=True)
class Assignment:
    question: int
    repeat: int
    left: Answer
    right: Answer


def percent(n: int, d: int) -> str | None:
    """Round half up to two decimals. No common answer is different from zero correct."""
    if not d:
        return None
    hundredths = (n * 20000 + d) // (2 * d)
    return f"{hundredths // 100}.{hundredths % 100:02d}"


def score(pairs: list[Assignment], limit: int | None) -> dict:
    if limit is not None and (type(limit) is not int or limit < 0):
        raise ValueError("bad deadline")
    keys = set()
    sides = ("a", "b")
    counts = {
        side: dict(on_time=0, late=0, missing=0, invalid=0, timely_correct=0, paired_correct=0)
        for side in sides
    }
    common = both = 0
    for p in pairs:
        key = (p.question, p.repeat)
        if key in keys or any(type(v) is not int or v < 1 for v in key):
            raise ValueError("duplicate or invalid assignment")
        keys.add(key)
        answers = (p.left, p.right)
        states = [a.status(limit) for a in answers]
        shared = all(s == "on_time" for s in states)
        common += shared
        both += shared and all(a.correct for a in answers)
        for side, status, answer in zip(sides, states, answers, strict=True):
            c = counts[side]
            c[status] += 1
            if status == "on_time" and answer.correct:
                c["timely_correct"] += 1
                c["paired_correct"] += shared
    if not keys:
        raise ValueError("no assignments")
    for c in counts.values():
        c["delivery_pct"] = percent(c["on_time"], len(keys))
        c["accuracy_pct"] = percent(c["paired_correct"], common)
    a, b = (counts[s]["paired_correct"] for s in sides)
    return dict(
        assigned=len(keys),
        common=common,
        both=both,
        only_a=a - both,
        only_b=b - both,
        neither=common - a - b + both,
        **counts,
    )


def example() -> list[Assignment]:
    # 17 shared, one more A, two more B. A has one fewer error on the shared set.
    missing = Answer(None, None)
    return [
        Assignment(
            q,
            1,
            Answer(1000, q != 17) if q <= 18 else missing,
            Answer(900, q not in (16, 17)) if q != 18 else missing,
        )
        for q in range(1, 21)
    ]


def collect(root: Path) -> dict:
    """Join by panel, instruction, repeat and question. Execution order varies by service."""
    panels = {}
    for name, source, reader in (("abstention", direct, first), ("flags", flags, second)):
        items = {}
        for r in reader.collect(root / name):
            if isinstance(r, first.Observation):
                model, repeat = f"{r.size}-{r.engine}", r.trial
            else:
                model, repeat = r.model, r.repeat
            key = r.rule, repeat, r.index, model
            if key in items:
                raise ValueError("duplicate observation")
            items[key] = [r.elapsed, r.row]
        for rule in source.RULES:
            rows = []
            for repeat in (1, 2):
                for i, case in enumerate(source.CASES):
                    answers = [items.pop((rule, repeat, i, m), None) for m in MODELS]
                    if None in answers:
                        raise ValueError("incomplete assignment")
                    rows.append([i + 1, repeat, case.kind, case.target, answers])
            panels[f"{name}-{rule}"] = rows
        if items:
            raise ValueError("unmatched records")
    return panels


def assignments(rows: list, left: int, right: int) -> list[Assignment]:
    if (left, right) not in PAIRS:
        raise ValueError("change only one factor")

    def grade(timing, target):
        ms, answer = timing
        return Answer(ms, None if answer is None else answer == target)

    return [
        Assignment(q, repeat, grade(answers[left], target), grade(answers[right], target))
        for q, repeat, _, target, answers in rows
    ]


def export(panels: dict, stream: TextIO):
    writer = csv.writer(stream, lineterminator="\n")
    shared = ("assigned", "common", "both", "only_a", "only_b", "neither")
    fields = (
        "on_time",
        "late",
        "invalid",
        "missing",
        "timely_correct",
        "paired_correct",
        "delivery_pct",
        "accuracy_pct",
    )
    writer.writerow(
        [
            "panel",
            "model_a",
            "model_b",
            "limit_ms",
            *shared,
            *(f"{side}_{k}" for side in ("a", "b") for k in fields),
        ]
    )
    for (name, rows), (left, right) in product(panels.items(), PAIRS):
        subset = assignments(rows, left, right)
        for limit in LIMITS:
            result = score(subset, limit)
            writer.writerow(
                [
                    name,
                    MODELS[left],
                    MODELS[right],
                    limit if limit is not None else "none",
                    *(result[k] for k in shared),
                    *(result[s][k] for s in ("a", "b") for k in fields),
                ]
            )


def render(panels: dict) -> str:
    labels = {
        name: [c.labels for c in source.CASES]
        for name, source in (("abstention", direct), ("flags", flags))
    }
    return with_data(
        TEMPLATE,
        "__PAIR_DATA__",
        dict(models=MODELS, panels=panels, pairs=PAIRS, labels=labels),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--csv", type=Path, required=True)
    parser.add_argument("--html", type=Path, required=True)
    args = parser.parse_args()
    panels = collect(args.root)
    page = render(panels)
    if args.csv.resolve() == args.html.resolve() or args.html.exists():
        raise FileExistsError("use distinct new files")
    with args.csv.open("x", encoding="utf-8-sig", newline="") as out:
        export(panels, out)
    with args.html.open("x", encoding="utf-8") as out:
        out.write(page)


if __name__ == "__main__":
    main()
