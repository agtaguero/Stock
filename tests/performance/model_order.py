"""Paired TEST-only row layout experiment. No files, URLs or prompts are accepted."""

import argparse
import json
from itertools import product
from random import Random
from unittest.mock import patch

from services.research import model_protocol as protocol
from tests.performance import model_review
from tests.performance.model_family import HINT, NAMES, exact_match

# In each quartet both layouts and both hints occur once. Repeat in reverse order.
QUARTETS = (
    ("one-name", "three-name", "one-row", "three-row"),
    ("three-name", "three-row", "one-name", "one-row"),
    ("one-row", "one-name", "three-row", "three-name"),
    ("three-row", "one-row", "three-name", "one-name"),
)
DECOYS = (
    ("本期归母净利润同比增长率", "上年同期归属于母公司所有者的净利润", "本期综合收益总额"),
    ("本期归属于母公司股东的净利润同比增长率", "本期少数股东综合收益", "上年同期归母净利润"),
    ("本期扣除非经常性损益后的归母净利润", "上年同期归属于母公司股东的净利润", "本期营业利润"),
    ("本期归属于母公司所有者的净利润同比增长率", "本期持续经营净利润", "上期归母净利润"),
)
_GRID = list(product(range(3), range(4), range(4)))
Random(1312457).shuffle(_GRID)
CASES = tuple(_GRID)
_ORIGINAL = protocol._catalogue_prompt


def directory(filing: protocol._Filing, pair: int) -> tuple[protocol._Cell, ...]:
    name, first, second = CASES[pair]
    side = filing.revision - 1
    # The exact same distractors, values and positions for all three titles.
    slot = first * 4 + second
    labels = DECOYS[(first + second + side * 2) % len(DECOYS)]
    cells = [
        protocol._Cell(f"other{i}", label, amount)
        for i, (label, amount) in enumerate(
            zip(labels, (filing.value, -310100, 851700), strict=True)
        )
    ]
    Random(34891 + 2 * slot + side).shuffle(cells)
    cells.insert((first, second)[side], protocol._Cell("parent", NAMES[name], filing.value))
    return tuple(cells)


def row_first(
    filing: protocol._Filing, rows: tuple[protocol._Cell, ...], *, aliases: bool = False
) -> str:
    """Invert only the final four key/value pairs. No new hint or in-context example."""
    text = _ORIGINAL(filing, rows, aliases=aliases)
    prefix, sep, catalogue = text.rpartition("\n")
    lookup = json.loads(catalogue)
    if (
        not sep
        or len(rows) != 4
        or len(lookup) != 4
        or tuple(lookup.values()) != ("R1", "R2", "R3", "R4")
    ):
        raise ValueError("ambiguous test labels")
    return prefix + sep + json.dumps({v: k for k, v in lookup.items()}, ensure_ascii=False)


def check_controls() -> dict:
    checked = 0
    for index, (_, first, second) in enumerate(CASES):
        for source, target in zip(protocol._FILINGS, (first, second), strict=True):
            cells = directory(source, index)
            if exact_match(cells) != f"R{target + 1}":
                raise ValueError("invalid test key")
            removed = cells[:target] + cells[target + 1 :]
            if (
                exact_match(removed) is not None
                or exact_match(cells + (cells[target],)) is not None
            ):
                raise ValueError("missing or duplicated target accepted")
            checked += 1
    if checked != 96:
        raise ValueError("incomplete controls")
    return dict(unique=checked, missing=checked, ambiguous=checked)


def evaluate(
    *,
    task: str,
    run_local: bool,
    protocol_name: protocol.LocalProtocol,
    model: str,
    port: int | None,
) -> dict:
    if task not in QUARTETS[0]:
        raise ValueError("未知的目录测试")
    controls = check_controls()
    hint = protocol._ALIAS_HINT if task.startswith("one-") else HINT
    layout = _ORIGINAL if task.endswith("-name") else row_first
    # Only the fixture builder, hint, number of pairs and JSON layout are replaced.
    # Use the same loopback checks, response schema, verifier and two-version rule.
    with (
        patch.object(model_review, "ORDERS", model_review.ORDERS * 2),
        patch.object(model_review, "formal_rows", directory),
        patch.object(protocol, "_ALIAS_HINT", hint),
        patch.object(protocol, "_catalogue_prompt", layout),
    ):
        result = model_review.labels_only(
            task="aliases", run_local=run_local, protocol_name=protocol_name, model=model, port=port
        )
    return {**result, "task": task, "exact_label_controls": controls}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task", choices=QUARTETS[0], required=True)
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
