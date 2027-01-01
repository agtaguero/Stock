"""Rehearse an isolated B-team tie check with three offline cloud formats.

A slot can reference only the fixed cases. No connection, account, local model,
key, dynamic prompt or live input. Do not run this on actual provider data.
"""

import json
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.quant.p2_tied import LIMIT, TRIALS, exercise
from services.research.p2_benchmark import PROVIDERS, Receipt, read_object
from services.research.pilot_protocol import MODELS

INSTRUCTION = (
    "只复核以下虚构样本，返回 JSON。task 原样，sum 为全部分数之和，"
    "above 为严格高于样本均值的全部编号，去重，顺序不限。只返回这三个字段。"
)
type Result = Literal["missing", "wire", "shape", "task", "labels", "different", "same"]


@dataclass(frozen=True, slots=True)
class Slot:
    stop: int
    trial: int
    provider: CloudProvider

    def __post_init__(self) -> None:
        if (
            type(self.provider) is not str
            or self.provider not in PROVIDERS
            or type(self.stop) is not int
            or not 0 <= self.stop < 3
            or type(self.trial) is not int
            or not 0 <= self.trial < TRIALS
        ):
            raise ValueError("未登记的复核题")

    @property
    def stamp(self) -> str:
        return f"B40/{self.stop}/{self.trial:02}/{self.provider}"

    def rows(self):
        return exercise(self.stop, PROVIDERS.index(self.provider), self.trial).masked


def question(slot: Slot) -> dict:
    """Positive list. Only synthetic aliases and scores, in label order."""
    if type(slot) is not Slot:
        raise ValueError("复核题不符")
    return dict(
        task=slot.stamp,
        rows=[dict(label=r.label, score=r.score) for r in slot.rows()],
        instruction=INSTRUCTION,
    )


def body(slot: Slot) -> bytes:
    content = json.dumps(question(slot), ensure_ascii=False, separators=(",", ":"))
    user = [dict(role="user", content=content)]
    options: dict
    if slot.provider == "openai":
        options = dict(input=user, store=False, max_output_tokens=128)
    else:
        options = dict(messages=user, max_tokens=128, stream_options=dict(include_usage=True))
        if slot.provider == "deepseek":
            options["thinking"] = {"type": "disabled"}
        else:
            options["enable_thinking"] = False
    return json.dumps(
        dict(model=MODELS[slot.provider], stream=True, **options),
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode()


@dataclass(frozen=True, slots=True)
class Finding:
    result: Result
    seconds: int | None = None
    tokens: int | None = None

    @property
    def timely(self) -> bool:
        return self.seconds is not None and self.seconds < 60

    @property
    def accepted(self) -> bool:
        return self.timely and self.result == "same"


def inspect(slot: Slot, seconds: int | None, chunks: Iterable[bytes] | None) -> Finding:
    """No untrusted strings leave this boundary. Late use still counts."""
    if type(slot) is not Slot:
        raise ValueError("复核题不符")
    if seconds is None and chunks is None:
        return Finding("missing")
    if type(seconds) is not int or not 0 <= seconds <= 3600 or chunks is None:
        raise ValueError("缺到达时间或回执")
    receipt = read_object(slot.provider, chunks)
    if isinstance(receipt, Receipt):
        return Finding("shape" if receipt.tokens is not None else "wire", seconds, receipt.tokens)
    answer, tokens = receipt
    if answer.get("task") != slot.stamp:
        return Finding("task", seconds, tokens)
    above = answer.get("above")
    total = answer.get("sum")
    if (
        answer.keys() != {"task", "sum", "above"}
        or type(total) is not int
        or abs(total) > 10**9
        or type(above) is not list
        or len(above) > LIMIT
    ):
        return Finding("shape", seconds, tokens)
    sample = slot.rows()
    valid = {r.label for r in sample}
    if any(type(x) is not str or x not in valid for x in above) or len(set(above)) != len(above):
        return Finding("labels", seconds, tokens)
    target = sum(r.score for r in sample)
    higher = {r.label for r in sample if r.score * len(sample) > target}
    ok = total == target and set(above) == higher
    return Finding("same" if ok else "different", seconds, tokens)
