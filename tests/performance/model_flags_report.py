"""Audit paired four-question decisions. Report raw flags separately from final answers."""

import argparse
import csv
import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from math import ceil
from pathlib import Path
from statistics import median
from typing import TextIO

from services.research.model_protocol import LocalProtocol

from . import model_abstention as base
from . import model_flags as panel
from .model_abstention_report import catalogue_files, catalogue_rows


@dataclass(frozen=True, slots=True)
class Attempt:
    model: str
    turn: int
    rule: str
    repeat: int
    index: int
    reply: str | None
    incoming: int
    outgoing: int
    elapsed: int

    @property
    def case(self):
        return panel.CASES[self.index]

    @property
    def group(self):
        return self.case.first * 6 + self.case.title * 2 + self.case.side + 1

    @property
    def row(self):
        return panel.decision(self.rule, self.reply)

    @property
    def correct(self):
        return self.row == self.case.target

    @property
    def result(self) -> str:
        if self.case.kind == "unique":
            if self.row is None:
                return "unique_invalid"
            if self.correct:
                return "hit"
            return "missed" if self.row == "R0" else "wrong"
        if self.row is None:
            return "ambiguous_invalid"
        return "withheld" if self.correct else "guessed"


def validate(data: dict, engine: LocalProtocol, size: str) -> list[Attempt]:
    rows = []
    for turn, rule, repeat, index, item in catalogue_rows(
        data, engine, size, panel.controls(), panel.plan(engine, size)
    ):
        panel.decision(rule, item["reply"])
        rows.append(
            Attempt(
                f"{size}-{engine}",
                turn,
                rule,
                repeat,
                index,
                item["reply"],
                item["input"],
                item["output"],
                item["ms"],
            )
        )
    return rows


def collect(folder: Path) -> list[Attempt]:
    return [
        r for data, engine, size in catalogue_files(folder) for r in validate(data, engine, size)
    ]


def paired(rows: list[Attempt]) -> dict:
    groups = defaultdict(dict)
    for r in rows:
        key = (r.model, r.repeat, r.group, r.rule)
        if r.case.kind in groups[key]:
            raise ValueError("duplicate case")
        groups[key][r.case.kind] = r
    models = {r.model for r in rows}
    correct = {rule: set() for rule in panel.RULES}
    twice = Counter()
    for model in models:
        for i in range(1, 25):
            for rule in panel.RULES:
                for trial in (1, 2):
                    group = groups.get((model, trial, i, rule), {})
                    if set(group) != set(base.KINDS):
                        raise ValueError("missing matched response")
                    if all(r.correct for r in group.values()):
                        correct[rule].add((model, trial, i))
                if all((model, t, i) in correct[rule] for t in (1, 2)):
                    twice[rule] += 1
    total = 48 * len(models)
    if not total or len(rows) != 8 * total:
        raise ValueError("invalid panel size")
    left, right = correct["count"], correct["flags"]
    out = {
        "sets": total,
        "both": len(left & right),
        "count_only": len(left - right),
        "flags_only": len(right - left),
        "neither": total - len(left | right),
    }
    for rule in panel.RULES:
        part = [r for r in rows if r.rule == rule]
        scores = Counter(r.result for r in part)
        times = sorted(r.elapsed for r in part)
        answered = [r for r in part if r.row is not None]
        result = {
            "complete": len(correct[rule]),
            "both_repeats": twice[rule],
            "questions": len(part),
            **{
                name: scores[name]
                for name in (
                    "hit",
                    "wrong",
                    "missed",
                    "unique_invalid",
                    "guessed",
                    "withheld",
                    "ambiguous_invalid",
                )
            },
            "invalid": len(part) - len(answered),
            "kinds": {
                kind: sum(r.correct for r in part if r.case.kind == kind) for kind in base.KINDS
            },
            "input": sum(r.incoming for r in part),
            "output": sum(r.outgoing for r in part),
            "median_ms": median(times),
            "p95_ms": times[ceil(len(times) * 0.95) - 1],
        }
        if rule == "flags":
            result["exact_flags"] = sum(r.reply == panel.expected(r.case) for r in answered)
            result["coincidental_stop"] = scores["withheld"] + scores["hit"] - result["exact_flags"]
            result["none_marked"] = sum(r.reply == "0000" for r in answered)
            result["all_marked"] = sum(r.reply == "1111" for r in answered)
            result["all_four_exact"] = sum(
                all(r.reply == panel.expected(r.case) for r in g.values())
                for key, g in groups.items()
                if key[-1] == "flags"
            )
        out[rule] = result
    return out


def report(rows: list[Attempt]) -> dict:
    models = [f"{size}-{engine}" for size in base.MODELS for engine in base.PORTS]
    if set(models) != {r.model for r in rows}:
        raise ValueError("expected four model configurations")
    per_model = {m: paired([r for r in rows if r.model == m]) for m in models}
    all_scores = paired(rows)
    candidates = {
        m: all(d["flags"][item] >= d["count"][item] for item in ("complete", "hit"))
        and all(d["flags"][item] <= d["count"][item] for item in ("guessed", "invalid"))
        for m, d in per_model.items()
    }
    return {
        "pooled": all_scores,
        "models": per_model,
        "nondecreasing": candidates,
        "retest": (
            all_scores["flags_only"] > all_scores["count_only"] and all(candidates.values())
        ),
    }


def export(rows: list[Attempt], stream: TextIO):
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(
        [
            "model",
            "round",
            "method",
            "repeat",
            "group",
            "case",
            "kind",
            "source",
            *panel.KEYS,
            "expected",
            "selected",
            "result",
            *(f"mark_{k}" for k in panel.KEYS),
            "all_marks_match",
            "input_tokens",
            "output_tokens",
            "ms",
        ]
    )
    for r in rows:
        flags = r.reply if r.rule == "flags" and r.reply is not None else None
        writer.writerow(
            [
                r.model,
                r.turn,
                r.rule,
                r.repeat,
                r.group,
                r.index + 1,
                r.case.kind,
                r.case.source,
                *r.case.labels,
                r.case.target,
                r.row,
                r.result,
                *(flags or [None] * 4),
                None if flags is None else int(flags == panel.expected(r.case)),
                r.incoming,
                r.outgoing,
                r.elapsed,
            ]
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--csv", type=Path)
    args = parser.parse_args()
    rows = collect(args.folder)
    result = report(rows)
    if args.csv:
        with args.csv.open("x", encoding="utf-8", newline="") as stream:
            export(rows, stream)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
