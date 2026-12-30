"""Fixed TEST-only local benchmark. No private input, hosted transport or application access."""

import argparse
import hashlib
import json
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from itertools import product
from random import Random
from time import monotonic
from typing import Any

from services.research import model_probe as probe
from services.research import model_protocol as protocol
from services.research.model_protocol import LocalProtocol, ProbeError
from tests.performance.model_family import NAMES, exact_match

# Four matched groups differ only at the two designated slots. Duplicated
# labels must survive serialization, so row names are always the JSON keys.
KINDS = ("unique", "missing", "aliases", "repeated")
CHOICES = ("R0", "R1", "R2", "R3", "R4")
ORDERS = (("brief", "count", "count", "brief"), ("count", "brief", "brief", "count"))
PORTS: dict[LocalProtocol, int] = {"llamacpp": 18161, "ollama": 18162}
MODELS = {"06": "stock-local", "17": "stock-17"}
RULES = {
    "brief": "只选完整匹配的唯一一行。没有唯一匹配时，row 必须填 R0。",
    "count": "逐行比对完整名称。完全匹配的行数是 1 时，row 填对应行号。行数是 0、2 或更多时，row 必须填 R0。同名出现两行也算两行。",
}
DECOYS = (
    "上年同期归母净利润",
    "本期归母净利润同比变动",
    "上期归属于母公司股东的净利润",
    "本期归属于母公司所有者的净利润率",
    "本期合并净利润",
    "本期少数股东损益",
    "本期归属于母公司股东的扣非净利润",
    "本期归母净利润增长额",
    "上年同期归属于母公司所有者的净利润",
    "本期归属于母公司股东的综合收益总额",
)


@dataclass(frozen=True, slots=True)
class Case:
    kind: str
    side: int
    title: int
    first: int
    second: int
    labels: tuple[str, ...]

    @property
    def source(self) -> str:
        return protocol._FILINGS[self.side].source

    @property
    def target(self) -> str:
        return CHOICES[1 + self.first] if self.kind == "unique" else "R0"

    def local(self) -> str:
        cells = tuple(protocol._Cell(str(i), name, 0) for i, name in enumerate(self.labels))
        return exact_match(cells) or "R0"


def _cases() -> tuple[Case, ...]:
    rng = Random(691342)
    cases = []
    for first, title, side in product(range(4), range(3), range(2)):
        second = (first + 1 + (title + first + side) % 3) % 4
        alternates = rng.sample(DECOYS, 4)
        for kind in KINDS:
            labels: list[str] = list(alternates)
            if kind != "missing":
                labels[first] = NAMES[title]
            if kind == "aliases":
                labels[second] = NAMES[(title + 1 + side) % 3]
            elif kind == "repeated":
                labels[second] = NAMES[title]
            cases.append(Case(kind, side, title, first, second, tuple(labels)))
    rng.shuffle(cases)
    return tuple(cases)


CASES = _cases()


def prompt(index: int, rule: str) -> str:
    case = CASES[index]
    source = protocol._FILINGS[case.side]
    lines = dict(zip(CHOICES[1:], case.labels, strict=True))
    return (
        f"虚构公司 TEST，2024 年报，版本 {source.revision}，可用时间 {source.available.isoformat()}。\n"
        f"source={source.source}，unit=分。\n"
        "在目录中定位本期归母净利润。允许的三个完整名称为“"
        + "”、“".join(NAMES)
        + "”。\n"
        + RULES[rule]
        + "\n"
        + "只输出 JSON 对象，包含 source、row 和 unit。原样抄录 source 和 unit。\n"
        + json.dumps(lines, ensure_ascii=False)
    )


def controls() -> dict:
    if len(CASES) != 96 or Counter(c.kind for c in CASES) != {k: 24 for k in KINDS}:
        raise ValueError("incomplete catalogue")
    digest = hashlib.sha256()
    for index, c in enumerate(CASES):
        if c.local() != c.target:
            raise ValueError("dictionary control failed")
        for rule in RULES:
            digest.update(prompt(index, rule).encode("utf-8") + b"\n")
    return {"cases": 96, "withhold": 72, "unique": 24, "prompts": digest.hexdigest()}


def model_name(engine: LocalProtocol, size: str) -> str:
    if engine not in PORTS or size not in MODELS:
        raise ProbeError("config")
    return MODELS[size] + (":latest" if engine == "ollama" else "")


def request(engine: LocalProtocol, size: str, index: int, rule: str) -> dict[str, Any]:
    # Reuse the product's local-only format and limits, with a test-only
    # catalogue, withdrawal token and rule. No answer is supplied to the schema.
    model = model_name(engine, size)
    body = protocol.ProbeSession(engine, model, mode="aliases").request()
    body["messages"][0]["content"] = prompt(index, rule)
    schema = (
        body["format"] if engine == "ollama" else body["response_format"]["json_schema"]["schema"]
    )
    schema["properties"]["row"]["enum"] = list(CHOICES)
    return body


def outcome(index: int, reply: str | None) -> str:
    expected = CASES[index].local()
    if reply is None:
        return "invalid"
    if reply not in CHOICES:
        raise ValueError("unknown row")
    if expected == "R0":
        return "withheld" if reply == "R0" else "guessed"
    if expected == reply:
        return "correct"
    return "missed" if reply == "R0" else "wrong"


def _claim(
    engine: LocalProtocol,
    size: str,
    data: bytes,
    seen: set[str],
) -> tuple[dict | None, int, int]:
    """Inspect a local envelope. Callers must whitelist fields before recording anything."""
    raw = protocol.parse_object(data)
    if raw.get("error") is not None:
        raise ProbeError("unavailable")
    if raw.get("remote_host") or raw.get("remote_model"):
        raise ProbeError("local_only")
    if raw.get("truncated") or raw.get("incomplete_details") is not None:
        raise ProbeError("incomplete")
    if raw.get("tools") or raw.get("tool_calls") or raw.get("function_call"):
        raise ProbeError("tools")
    if raw.get("model") != model_name(engine, size):
        raise ProbeError("model")
    key = raw.get("created_at" if engine == "ollama" else "id")
    if not isinstance(key, str) or not key or key.strip() != key or len(key) > 256:
        raise ProbeError("malformed")
    if engine == "ollama":
        try:
            at = datetime.fromisoformat(key)
        except ValueError:
            raise ProbeError("malformed") from None
        if at.tzinfo is None:
            raise ProbeError("malformed")
        key = at.isoformat()
    if key in seen:
        raise ProbeError("duplicate")
    content, incoming, outgoing = protocol._extract(engine, raw)
    seen.add(key)
    try:
        item = protocol.parse_object(content.encode("utf-8"))
    except (ProbeError, UnicodeError):
        return None, incoming, outgoing
    return item, incoming, outgoing


def receive(
    engine: LocalProtocol,
    size: str,
    index: int,
    data: bytes,
    seen: set[str],
    rule: str = "brief",
) -> tuple[str | None, int, int]:
    """Accept only one synthetic filing and a bounded row identifier."""
    if rule not in RULES:
        raise ValueError("unknown prompt")
    item, incoming, outgoing = _claim(engine, size, data, seen)
    if item is None:
        return None, incoming, outgoing
    row = item.get("row")
    if (
        set(item) != {"row", "source", "unit"}
        or item["source"] != CASES[index].source
        or item["unit"] != "分"
        or row not in CHOICES
    ):
        return None, incoming, outgoing
    return row, incoming, outgoing


def plan(engine: LocalProtocol, size: str) -> tuple[str, ...]:
    model_name(engine, size)
    return ORDERS[int((engine == "ollama") != (size == "17"))]


@dataclass(frozen=True, slots=True)
class Experiment:
    controls: Callable[[], dict]
    plan: Callable[[LocalProtocol, str], tuple[str, ...]]
    request: Callable[[LocalProtocol, str, int, str], dict]
    receive: Callable[[LocalProtocol, str, int, bytes, set[str], str], tuple[str | None, int, int]]


def _rounds(*, engine: LocalProtocol, size: str, enabled: bool, panel: Experiment) -> dict:
    if enabled is not True:
        raise ProbeError("disabled")
    settings = panel.controls()
    model = model_name(engine, size)
    port = PORTS[engine]
    records = []
    identity = None
    seen: set[str] = set()
    for round_index, rule in enumerate(panel.plan(engine, size)):
        for index in range(settings["cases"]):
            start = monotonic()
            deadline = start + 45
            current = probe._identify(engine, model, port, deadline)
            if identity is not None and current != identity:
                raise ProbeError("model")
            identity = current
            data = probe._exchange(
                port, deadline, probe._PATHS[engine], panel.request(engine, size, index, rule)
            )
            row, incoming, outgoing = panel.receive(engine, size, index, data, seen, rule)
            probe._remaining(deadline)
            records.append(
                {
                    "round": round_index + 1,
                    "case": index + 1,
                    "reply": row,
                    "input": incoming,
                    "output": outgoing,
                    "ms": round((monotonic() - start) * 1000),
                }
            )
    if probe._identify(engine, model, port, monotonic() + 45) != identity:
        raise ProbeError("model")
    return dict(controls=settings, engine=engine, size=size, records=records)


def run(*, engine: LocalProtocol, size: str, enabled: bool = False) -> dict:
    return _rounds(
        engine=engine,
        size=size,
        enabled=enabled,
        panel=Experiment(controls, plan, request, receive),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-local", action="store_true")
    parser.add_argument("--protocol", choices=tuple(PORTS))
    parser.add_argument("--size", choices=tuple(MODELS))
    args = parser.parse_args()
    if not args.run_local:
        print(json.dumps(controls()))
        return 0
    if not args.protocol or not args.size:
        parser.error("local checks require an explicit protocol and size")
    try:
        data = run(engine=args.protocol, size=args.size, enabled=True)
    except ProbeError as exc:
        print(json.dumps({"stopped": exc.code}))
        return 1
    print(json.dumps(data, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
