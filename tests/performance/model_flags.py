"""Compare one row choice with four independent membership flags on new TEST catalogues."""

import argparse
import hashlib
import json
import re
from collections import Counter
from itertools import product
from random import Random

from services.research import model_protocol as protocol
from services.research.model_protocol import LocalProtocol, ProbeError
from tests.performance import model_abstention as base
from tests.performance.model_family import NAMES

KEYS = base.CHOICES[1:]
RULES = {
    "count": base.RULES["count"]
    + "\n只输出 JSON 对象，包含 source、row 和 unit。原样抄录 source 和 unit。",
    "flags": (
        "逐行判断。R1 至 R4 各自的完整名称等于上述任意一个名称时填 true，否则填 false。"
        "可以全部为 false，也可以有多行是 true。重复行逐行填写。\n"
        "只输出 JSON 对象，包含 source、R1、R2、R3、R4 和 unit。原样抄录 source 和 unit。"
    ),
}
DECOYS = (
    "本期归母净利润同比增速",
    "上期归母净利润",
    "上期归属于母公司所有者的净利润",
    "上年同期归属于母公司股东的净利润",
    "本期归属于母公司所有者的净利润同比变动",
    "本期少数股东综合收益总额",
    "本期母公司个别报表净利润",
    "本期归属于母公司股东的其他综合收益",
    "本期归属于母公司股东的净利润增长率",
    "本期归属于母公司所有者的扣非净利润",
    "本期归母净利润占比",
    "上期归属于母公司股东的扣非净利润",
)


def _cases() -> tuple[base.Case, ...]:
    rng = Random(351427)
    batch = []
    for first, title, side in product(range(4), range(3), range(2)):
        second = (first - 1 - (first + title + side) % 3) % 4
        others = rng.sample(DECOYS, 4)
        for kind in base.KINDS:
            labels = list(others)
            if kind != "missing":
                labels[first] = NAMES[title]
            if kind == "aliases":
                labels[second] = NAMES[(title + 2 - side) % 3]
            if kind == "repeated":
                labels[second] = NAMES[title]
            batch.append(base.Case(kind, side, title, first, second, tuple(labels)))
    rng.shuffle(batch)
    return tuple(batch)


CASES = _cases()


def expected(case: base.Case) -> str:
    return "".join("1" if label in NAMES else "0" for label in case.labels)


def decision(rule: str, answer: str | None) -> str | None:
    """Reduce predictions alone. No access to the case, expected row or labels."""
    if rule not in RULES:
        raise ValueError("unknown condition")
    if answer is None:
        return None
    if rule == "count":
        if answer not in base.CHOICES:
            raise ValueError("bad choice")
        return answer
    if not isinstance(answer, str) or not re.fullmatch("[01]{4}", answer):
        raise ValueError("bad flags")
    return KEYS[answer.index("1")] if answer.count("1") == 1 else "R0"


def prompt(index: int, rule: str) -> str:
    case = CASES[index]
    source = protocol._FILINGS[case.side]
    return (
        f"虚构公司 TEST，2024 年报，版本 {source.revision}，可用时间 {source.available.isoformat()}。\n"
        f"source={source.source}，unit=分。\n"
        "在目录中定位本期归母净利润。允许的三个完整名称为“"
        + "”、“".join(NAMES)
        + "”。\n"
        + RULES[rule]
        + "\n"
        + json.dumps(dict(zip(KEYS, case.labels, strict=True)), ensure_ascii=False)
    )


def plan(engine: LocalProtocol, size: str) -> tuple[str, ...]:
    return tuple("flags" if v == "brief" else v for v in base.plan(engine, size))


def request(engine: LocalProtocol, size: str, index: int, rule: str) -> dict:
    body = base.request(engine, size, index, "count")
    body["messages"][0]["content"] = prompt(index, rule)
    if rule == "flags":
        schema = (
            body["format"]
            if engine == "ollama"
            else body["response_format"]["json_schema"]["schema"]
        )
        fields = schema["properties"]
        schema["properties"] = {
            "source": fields["source"],
            **{row: {"type": "boolean"} for row in KEYS},
            "unit": fields["unit"],
        }
        schema["required"] = list(schema["properties"])
    return body


def controls() -> dict:
    if len(CASES) != 96 or Counter(c.kind for c in CASES) != {k: 24 for k in base.KINDS}:
        raise ValueError("wrong panel")
    all_labels = {c.labels for c in CASES}
    if len(all_labels) != len(CASES) or all_labels.intersection(c.labels for c in base.CASES):
        raise ValueError("reused catalogue")
    digest = hashlib.sha256()
    for i, c in enumerate(CASES):
        if c.target != c.local() or decision("flags", expected(c)) != c.target:
            raise ValueError("invalid truth table")
        for rule in RULES:
            digest.update(prompt(i, rule).encode("utf-8") + b"\n")
    return {"cases": len(CASES), "prompts": digest.hexdigest(), "sets": 24}


def receive(
    engine: LocalProtocol, size: str, index: int, data: bytes, seen: set[str], rule: str
) -> tuple[str | None, int, int]:
    if rule not in RULES:
        raise ValueError("unknown condition")
    item, incoming, outgoing = base._claim(engine, size, data, seen)
    answer = None
    if item and item.get("source") == CASES[index].source and item.get("unit") == "分":
        if rule == "count":
            if set(item) == {"source", "unit", "row"} and item["row"] in base.CHOICES:
                answer = item["row"]
        elif set(item) == {"source", "unit", *KEYS} and all(type(item[k]) is bool for k in KEYS):
            answer = "".join("1" if item[k] else "0" for k in KEYS)
    return answer, incoming, outgoing


def run(*, engine: LocalProtocol, size: str, enabled: bool = False) -> dict:
    return base._rounds(
        engine=engine,
        size=size,
        enabled=enabled,
        panel=base.Experiment(controls, plan, request, receive),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-local", action="store_true")
    parser.add_argument("--protocol", choices=tuple(base.PORTS))
    parser.add_argument("--size", choices=tuple(base.MODELS))
    args = parser.parse_args()
    if not args.run_local:
        print(json.dumps(controls()))
        return 0
    if not args.protocol or not args.size:
        parser.error("specify the local protocol and model size")
    try:
        result = run(engine=args.protocol, size=args.size, enabled=True)
    except ProbeError as exc:
        print(json.dumps({"stopped": exc.code}))
        return 1
    print(json.dumps(result, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
