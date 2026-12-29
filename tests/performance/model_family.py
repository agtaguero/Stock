"""Held-out row matching with three supported labels and near-duplicate distractors.

These fixed TEST catalogues are independent of both the app's two examples and
the original 24 hint trials. No user-supplied prompt, document or host.
"""

import argparse
import json
from dataclasses import replace
from random import Random
from unittest.mock import patch

from services.research import model_protocol as protocol
from tests.performance import model_review

NAMES = ("本期归母净利润", "本期归属于母公司所有者的净利润", "本期归属于母公司股东的净利润")
HINT = "本题只匹配以下三个完整科目名之一：" + "、".join(f"“{name}”" for name in NAMES) + "。\n"
DECOYS = (
    ("上期归属于母公司股东的净利润", "本期归母净利润同比增减额", "本期扣非归母净利润"),
    ("本期归属于母公司股东的净利润增减额", "上年同期归母净利润", "本期少数股东损益"),
    ("上期归属于母公司所有者的净利润", "本期归母净利润同比变动额", "本期净利润"),
    (
        "本期归属于母公司所有者的净利润增减额",
        "本期扣除非经常性损益后的归母净利润",
        "上期归母净利润",
    ),
)
# Each field appears twice at each position per source. The joint grid includes all
# 16 ordered position pairs, including cases where the amendment kept the same row.
SHIFTS = ((0, 1), (2, 3), (3, 1))
GRID = tuple(
    (name, pos, (pos + shift) % 4)
    for name, shifts in enumerate(SHIFTS)
    for shift in shifts
    for pos in range(4)
)
ORDER = list(range(len(GRID)))
Random(31071947).shuffle(ORDER)
CASES = tuple(GRID[i] for i in ORDER)


def directory(filing: protocol._Filing, pair: int) -> tuple[protocol._Cell, ...]:
    name, a, b = CASES[pair]
    side = filing.revision - 1
    labels = DECOYS[(a + side + ORDER[pair] // 4) % 4]
    cells = [
        protocol._Cell(f"other{i}", label, value)
        for i, (label, value) in enumerate(
            zip(labels, (filing.value, -728100, 871300), strict=True)
        )
    ]
    Random(20581217 + 2 * pair + side).shuffle(cells)
    cells.insert((a, b)[side], protocol._Cell("parent", NAMES[name], filing.value))
    return tuple(cells)


def exact_match(rows: tuple[protocol._Cell, ...]) -> str | None:
    """Use only literal row labels. Refuse missing or ambiguous matches."""
    matches = [i for i, item in enumerate(rows, 1) if item.label in NAMES]
    return f"R{matches[0]}" if len(matches) == 1 else None


def dictionary_controls() -> dict:
    unique = missing = ambiguous = 0
    for pair, (_, a, b) in enumerate(CASES):
        for filing, pos in zip(protocol._FILINGS, (a, b), strict=True):
            cells = directory(filing, pair)
            reduced = list(cells)
            reduced[pos] = replace(cells[pos], label="更正前归母净利润")
            duplicate = list(cells)
            i = (pos + 1) % 4
            duplicate[i] = replace(cells[i], label=next(v for v in NAMES if v != cells[pos].label))
            unique += exact_match(cells) == f"R{pos + 1}"
            missing += exact_match(tuple(reduced)) is None
            ambiguous += exact_match(tuple(duplicate)) is None
    if (unique, missing, ambiguous) != (48, 48, 48):
        raise ValueError("固定目录的逐字匹配或缺项检查失败")
    return {"unique": unique, "missing": missing, "ambiguous": ambiguous}


def evaluate(
    *,
    task: str,
    run_local: bool,
    protocol_name: protocol.LocalProtocol,
    model: str,
    port: int | None,
) -> dict:
    if task not in ("single", "family"):
        raise ValueError("请选择单一全称或三个名称")
    baseline = dictionary_controls()
    hint = protocol._ALIAS_HINT if task == "single" else HINT
    # Only the labels and this one instruction differ from the previous experiment.
    # The application verifier, schemas and loopback transport stay unchanged.
    with (
        patch.object(model_review, "formal_rows", directory),
        patch.object(protocol, "_ALIAS_HINT", hint),
    ):
        result = model_review.labels_only(
            task="aliases", run_local=run_local, protocol_name=protocol_name, model=model, port=port
        )
    return {**result, "task": task, "exact_label_controls": baseline}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task", choices=("single", "family"), required=True)
    parser.add_argument("--run-local", action="store_true")
    parser.add_argument("--protocol", choices=("llamacpp", "ollama"), default="llamacpp")
    parser.add_argument("--model", default="")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    if args.run_local and not args.model:
        parser.error("本机评测需要本机模型别名")
    try:
        result = evaluate(
            task=args.task,
            run_local=args.run_local,
            protocol_name=args.protocol,
            model=args.model,
            port=args.port,
        )
    except ValueError:
        parser.error("核对本机配置和固定样本失败")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return int(args.run_local and result["verified_pairs"] != result["planned_pairs"])


if __name__ == "__main__":
    raise SystemExit(main())
