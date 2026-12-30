"""Verify the crossed TEST catalogues before producing the per-attempt CSV."""

import argparse
import csv
import json
from collections import Counter
from itertools import combinations
from math import ceil
from pathlib import Path
from statistics import median
from typing import TextIO

from .model_order import CASES, NAMES, QUARTETS
from .probe_report import ENGINES, checked

TASKS = QUARTETS[0]
KEYS = [{"expected": [f"R{a + 1}", f"R{b + 1}"]} for _, a, b in CASES]


def validate(data: dict, task: str, size: str, engine: str) -> list:
    controls = data.get("exact_label_controls")
    if (
        not isinstance(controls, dict)
        or controls != {"unique": 96, "missing": 96, "ambiguous": 96}
        or any(type(n) is not int for n in controls.values())
    ):
        raise ValueError("incomplete local controls")
    items = checked(data, task, size, engine, KEYS)
    times = sorted(ms for good, ms, _ in items if good)
    expected = (
        {"median": median(times), "p95": times[ceil(len(times) * 0.95) - 1]} if times else None
    )
    if data.get("verified_pair_ms") != expected:
        raise ValueError("successful pair durations differ")
    return items


def collect(folder: Path) -> dict:
    """Pair by protocol, weights, case and repetition, independently of run order."""
    panel = {}
    seen = set()
    for (size, engine), order in zip(ENGINES, QUARTETS, strict=True):
        for run, task in enumerate(order + order[::-1], 1):
            path = folder / f"{size}-{engine}-{run}.json"
            info = path.stat()
            identity = (info.st_dev, info.st_ino)
            if identity in seen:
                raise ValueError("one trial file used twice")
            seen.add(identity)
            data = json.loads(path.read_text(encoding="utf-8"))
            repeat = int(run > 4) + 1
            results = validate(data, task, size, engine)
            for pair, (ok, ms, bad) in enumerate(results, 1):
                status = "ok" if ok else "mismatch" if bad else "citation"
                key = (size, engine, pair, repeat)
                panel.setdefault(key, {})[task] = (status, ms, run)
    if len(panel) != 384 or any(set(record) != set(TASKS) for record in panel.values()):
        raise ValueError("incomplete conditions")
    return panel


def counts(panel: dict) -> dict:
    def passed(key, task):
        return panel[key][task][0] == "ok"

    summary = {}
    for task in TASKS:
        outcomes = Counter(r[task][0] for r in panel.values())
        models = [sum(passed(k, task) for k in panel if k[:2] == engine) for engine in ENGINES]
        titles = [
            sum(passed(k, task) for k in panel if CASES[k[2] - 1][0] == word) for word in range(3)
        ]
        flips = sum(
            passed(key, task) != passed((*key[:3], 2), task) for key in panel if key[3] == 1
        )
        summary[task] = dict(status=dict(outcomes), engines=models, titles=titles, flips=flips)
    paired = {}
    for left, right in combinations(TASKS, 2):
        outcome = Counter((passed(k, left), passed(k, right)) for k in panel)
        paired[left + "/" + right] = [
            outcome[a, b] for a, b in ((True, True), (True, False), (False, True), (False, False))
        ]
    return dict(tasks=summary, paired=paired)


def export(panel: dict, stream: TextIO) -> None:
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(
        [
            "权重",
            "协议",
            "轮次",
            "重复",
            "组号",
            "目标名称",
            "原稿行号",
            "更正行号",
            "提示",
            "目录的键",
            "结果",
            "整组耗时毫秒",
        ]
    )
    labels = {"ok": "通过", "mismatch": "回执不符", "citation": "行号不符"}
    for (size, engine, pair, repeat), record in sorted(panel.items()):
        name, a, b = CASES[pair - 1]
        for task in TASKS:
            status, ms, run = record[task]
            writer.writerow(
                [
                    "0.6B" if size == "06" else "1.7B",
                    "llama.cpp" if engine == "llamacpp" else "Ollama",
                    run,
                    repeat,
                    pair,
                    NAMES[name],
                    f"R{a + 1}",
                    f"R{b + 1}",
                    "单一全称" if task.startswith("one-") else "三种名称",
                    "行号" if task.endswith("-row") else "名称",
                    labels[status],
                    ms,
                ]
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    records = collect(args.folder)
    with args.output.open("x", encoding="utf-8-sig", newline="") as out:
        export(records, out)
    print(json.dumps(counts(records), indent=2))
