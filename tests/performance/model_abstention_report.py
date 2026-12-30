"""Rebuild abstention scores from four complete local panels without free-form text."""

import argparse
import csv
import json
from collections import Counter
from dataclasses import dataclass
from math import ceil
from pathlib import Path
from statistics import median
from typing import TextIO

from services.research.model_protocol import MAX_TOKENS, LocalProtocol
from tests.performance import model_abstention as panel

OUTCOMES = ("correct", "missed", "wrong", "withheld", "guessed", "invalid")
ACCEPT = ("correct", "withheld")


@dataclass(frozen=True, slots=True)
class Observation:
    engine: LocalProtocol
    size: str
    turn: int
    rule: str
    trial: int
    index: int
    row: str | None
    incoming: int
    outgoing: int
    elapsed: int

    @property
    def case(self) -> panel.Case:
        return panel.CASES[self.index]

    @property
    def result(self) -> str:
        return panel.outcome(self.index, self.row)


def catalogue_rows(
    data: dict, engine: LocalProtocol, size: str, controls: dict, plan: tuple[str, ...]
):
    """Shared fixed-panel checks. Each caller must validate its own reply vocabulary."""
    if (
        not isinstance(data, dict)
        or set(data) != {"engine", "size", "controls", "records"}
        or data["engine"] != engine
        or data["size"] != size
        or data["controls"] != controls
        or any(type(data["controls"][k]) is not type(v) for k, v in controls.items())
    ):
        raise ValueError("unexpected model or controls")
    count = controls["cases"]
    rows = data["records"]
    if type(rows) is not list or len(rows) != len(plan) * count:
        raise ValueError("expected four complete rounds")
    for pos, item in enumerate(rows):
        turn, index = divmod(pos, count)
        if (
            not isinstance(item, dict)
            or set(item) != {"round", "case", "reply", "input", "output", "ms"}
            or any(type(item[k]) is not int for k in ("round", "case", "input", "output", "ms"))
            or item["round"] != turn + 1
            or item["case"] != index + 1
            or not 1 <= item["input"] <= 1_000_000
            or not 1 <= item["output"] <= MAX_TOKENS
            or not 0 <= item["ms"] <= 45_000
            or (item["reply"] is not None and type(item["reply"]) is not str)
        ):
            raise ValueError("invalid, reordered or unexpected record")
        rule = plan[turn]
        trial = 1 + plan[:turn].count(rule)
        yield turn + 1, rule, trial, index, item


def validate(data: dict, engine: LocalProtocol, size: str) -> list[Observation]:
    results = []
    for turn, rule, trial, index, item in catalogue_rows(
        data, engine, size, panel.controls(), panel.plan(engine, size)
    ):
        if item["reply"] is not None and item["reply"] not in panel.CHOICES:
            raise ValueError("invalid row")
        results.append(
            Observation(
                engine,
                size,
                turn,
                rule,
                trial,
                index,
                item["reply"],
                item["input"],
                item["output"],
                item["ms"],
            )
        )
    return results


def catalogue_files(folder: Path):
    for size in panel.MODELS:
        for engine in panel.PORTS:
            file = folder / f"{size}-{engine}.json"
            if file.is_symlink() or not file.is_file() or file.stat().st_size > 256 * 1024:
                raise ValueError("missing or invalid panel")
            data = json.loads(file.read_bytes(), object_pairs_hook=panel.protocol._unique)
            yield data, engine, size


def collect(folder: Path) -> list[Observation]:
    return [
        row
        for data, engine, size in catalogue_files(folder)
        for row in validate(data, engine, size)
    ]


def score(rows: list[Observation]) -> dict:
    counts = Counter(r.result for r in rows)
    return {"total": len(rows), **{name: counts[name] for name in OUTCOMES}}


def summarize(rows: list[Observation]) -> dict:
    results = {}
    for rule in panel.RULES:
        subset = [r for r in rows if r.rule == rule]
        first = {(r.size, r.engine, r.index): r for r in subset if r.trial == 1}
        second = {(r.size, r.engine, r.index): r for r in subset if r.trial == 2}
        if first.keys() != second.keys() or len(first) != len(subset) // 2 or not first:
            raise ValueError("missing repeated question")
        times = sorted(r.elapsed for r in subset)
        results[rule] = dict(
            summary=score(subset),
            kinds={k: score([r for r in subset if r.case.kind == k]) for k in panel.KINDS},
            changed=sum(r.row != second[k].row for k, r in first.items()),
            status_changed=sum(r.result != second[k].result for k, r in first.items()),
            pairs=len(first),
            input=sum(r.incoming for r in subset),
            output=sum(r.outgoing for r in subset),
            median_ms=median(times),
            p95_ms=times[ceil(0.95 * len(times)) - 1],
            max_ms=times[-1],
        )
    by_rule = {
        rule: {(r.size, r.engine, r.index, r.trial): r for r in rows if r.rule == rule}
        for rule in panel.RULES
    }
    a, b = by_rule["brief"], by_rule["count"]
    if a.keys() != b.keys() or len(a) * 2 != len(rows):
        raise ValueError("missing prompt pair")
    pairs = Counter((r.result in ACCEPT, b[k].result in ACCEPT) for k, r in a.items())
    results["comparison"] = dict(
        both=pairs[True, True],
        brief_only=pairs[True, False],
        count_only=pairs[False, True],
        neither=pairs[False, False],
    )
    return results


def report(rows: list[Observation]) -> dict:
    return {
        "all": summarize(rows),
        "groups": {
            size + "-" + engine: summarize(
                [r for r in rows if r.size == size and r.engine == engine]
            )
            for size in panel.MODELS
            for engine in panel.PORTS
        },
    }


def export(rows: list[Observation], stream: TextIO) -> None:
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(
        [
            "模型",
            "服务",
            "执行轮次",
            "提示",
            "重复",
            "题号",
            "题型",
            "来源",
            "标准行号",
            "模型行号",
            "判定",
            "耗时毫秒",
            "输入令牌",
            "输出令牌",
            "R1",
            "R2",
            "R3",
            "R4",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                "Qwen3-" + ("0.6B" if r.size == "06" else "1.7B"),
                r.engine,
                r.turn,
                r.rule,
                r.trial,
                r.index + 1,
                r.case.kind,
                r.case.source,
                r.case.target,
                r.row or "",
                r.result,
                r.elapsed,
                r.incoming,
                r.outgoing,
                *r.case.labels,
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
        with args.csv.open("x", encoding="utf-8-sig", newline="") as f:
            export(rows, f)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
