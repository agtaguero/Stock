"""Rebuild the offline synthetic-model review without contacting a server."""

import argparse
import json
from collections import Counter
from pathlib import Path

from services.research import model_protocol as protocol
from tests.performance import model_family, model_holdout, model_review, model_sweep

NUMBERS = {
    "extract": (model_review.NUMERIC_SEED, model_review.amounts),
    "sweep": (model_sweep.SEED, model_sweep.amounts),
    "holdout": (model_holdout.HOLDOUT_SEED, model_holdout.amounts),
}
ORDERS = ("distractors", "formal", "formal", "distractors")
HINT_ROUNDS = ("formal", "aliases", "aliases", "formal")
FAMILY_ROUNDS = ("single", "family", "family", "single")
ENGINES = (("06", "llamacpp"), ("06", "ollama"), ("17", "llamacpp"), ("17", "ollama"))


def sources(task: str) -> list[dict]:
    """Rebuild the known answers from frozen fixtures. No user-provided labels."""
    if task in NUMBERS:
        return [{"values": [str(a), str(b)]} for a, b in NUMBERS[task][1](32)]
    if task not in ("locate", "distractors", "formal", "aliases", *FAMILY_ROUNDS):
        raise ValueError("未知的模拟题目")
    cases = []
    for pair, order in enumerate(model_review.ORDERS):
        titles = []
        expected = []
        for filing in protocol._FILINGS:
            if task == "locate":
                cells = protocol._cells(filing)
                rows = tuple(cells[i] for i in order)
            elif task == "distractors":
                rows = model_review.independent_rows(filing, pair)
            elif task in FAMILY_ROUNDS:
                rows = model_family.directory(filing, pair)
            else:
                rows = model_review.formal_rows(filing, pair)
            titles.append([r.label for r in rows])
            expected.append(next(f"R{idx}" for idx, r in enumerate(rows, 1) if r.key == "parent"))
        cases.append({"titles": titles, "expected": expected})
        if task in FAMILY_ROUNDS:
            name, a, b = model_family.CASES[pair]
            if any(
                titles[side][position] != model_family.NAMES[name]
                for side, position in enumerate((a, b))
            ):
                raise ValueError("测试目录与科目名称不符")
            cases[-1]["target"] = model_family.NAMES[name]
    return cases


def checked(data: dict, task: str, size: str, engine: str, cases: list[dict]) -> list[list]:
    """Only publish a derived status and time. Raw responses never enter the report."""
    model = {"06": "stock-local", "17": "stock-17"}[size] + (
        ":latest" if engine == "ollama" else ""
    )
    if data["protocol"] != engine or data["model"] != model or data["network"] != "loopback":
        raise ValueError("服务类型、权重或环境不符")
    n = len(cases)
    integers = ["planned_pairs", "attempted_pairs", "verified_pairs", "accepted_controls"]
    integers += ["seed", "rejected_constant_answers"] if task in NUMBERS else ["rejected_decoys"]
    if (
        any(type(data.get(k)) is not int for k in integers)
        or not isinstance(data.get("failures"), dict)
        or any(type(value) is not int for value in data["failures"].values())
    ):
        raise ValueError("计数或种子不符")
    if not (data["planned_pairs"] == data["attempted_pairs"] == len(data["rows"]) == n):
        raise ValueError("尝试次数不足或重复")
    numeric = task in NUMBERS
    if data["accepted_controls"] != 2 * n:
        raise ValueError("缺少正确对照")
    if numeric:
        if data["seed"] != NUMBERS[task][0] or data["rejected_constant_answers"] != 2 * n:
            raise ValueError("金额基准与记录不符")
    elif data["task"] != task or data["rejected_decoys"] != 6 * n:
        raise ValueError("行号基准与记录不符")
    if task in FAMILY_ROUNDS:
        controls = data.get("exact_label_controls")
        if (
            not isinstance(controls, dict)
            or controls != {"unique": 48, "missing": 48, "ambiguous": 48}
            or any(type(x) is not int for x in controls.values())
        ):
            raise ValueError("缺少逐字匹配、缺项或多项对照")
    results = []
    counts = Counter()
    for i, (sample, case) in enumerate(zip(data["rows"], cases, strict=True), 1):
        elapsed = sample["elapsed_ms"]
        if (
            type(sample["pair"]) is not int
            or sample["pair"] != i
            or type(elapsed) is not int
            or not 0 <= elapsed <= 600000
        ):
            raise ValueError("请检查组号和耗时")
        if numeric:
            amounts = sample["expected_fen"]
            if (
                not all(type(x) is int for x in amounts)
                or list(map(str, amounts)) != case["values"]
            ):
                raise ValueError("预期金额不一致")
        elif sample["expected_rows"] != case["expected"]:
            raise ValueError("预期行号不一致")
        status = sample["status"]
        if status not in ("ok", "mismatch") and (numeric or status != "citation"):
            raise ValueError("模型评测缺失或出现其他失败")
        counts[status] += 1
        # A mismatch can also mean a wrong source, unit or version. A row
        # error must be identified by the verifier's separate citation code.
        results.append([status == "ok", elapsed, status == "mismatch"])
    if counts.pop("ok", 0) != data["verified_pairs"] or dict(counts) != data["failures"]:
        raise ValueError("逐项结果与总计不符")
    return results


def collect(folder: Path, *, aliases: bool = False, families: bool = False) -> list[dict]:
    panels = []
    hints = HINT_ROUNDS if aliases or families else ()
    extra = FAMILY_ROUNDS if families else ()
    for i, task in enumerate((*NUMBERS, "locate", "distractors", *ORDERS, *hints, *extra)):
        cases = sources(task)
        series = []
        for size, engine in ENGINES:
            if i < 5:
                record = folder / "models" / size / f"final-{engine}-{task}.json"
            elif i >= 13:
                record = folder / "families" / f"{size}-{engine}-{i - 12}.json"
            elif i >= 9:
                record = folder / "aliases" / f"{size}-{engine}-{i - 8}.json"
            else:
                record = folder / "wording" / f"{size}-{engine}-{i - 4}.json"
            if record.is_symlink() or not record.is_file() or record.stat().st_size > 524288:
                raise ValueError(f"不能读取记录 {record.name}")
            data = json.loads(record.read_bytes())
            series.append(checked(data, task, size, engine, cases))
        panels.append({"cases": cases, "series": series})
    return panels


def render(folder: Path, *, aliases: bool = False, families: bool = False) -> str:
    template = Path(__file__).with_suffix(".html").read_text()
    token = "__MEASURED_CASES__"
    if template.count(token) != 1:
        raise ValueError("模板缺少数据占位")
    payload = json.dumps(
        collect(folder, aliases=aliases, families=families),
        ensure_ascii=False,
        separators=(",", ":"),
    ).replace("<", "\\u003c")
    return template.replace(token, payload)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--aliases", action="store_true", help="Include the four matched prompt-hint rounds"
    )
    parser.add_argument(
        "--families", action="store_true", help="Include both hint trials and the new label set"
    )
    opts = parser.parse_args()
    page = render(opts.folder, aliases=opts.aliases, families=opts.families)
    with opts.output.open("x", encoding="utf-8") as handle:
        handle.write(page)
