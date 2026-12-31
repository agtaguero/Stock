"""Deterministic two-turn streams. Build no client and persist only aggregate, synthetic counts."""

import json
from dataclasses import replace
from pathlib import Path

from packages.contracts.pilot_research import CloudProvider
from services.research.model_protocol import ProbeError
from services.research.p2_tool_stream import StreamingRehearsal
from services.research.pilot_cloud import Blocked, Grant
from services.research.pilot_protocol import MODELS, Packet, Stage, fixture
from services.research.policy import Quota
from tests.performance import p2_chat as chat
from tests.performance import p2_subscription as responses

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/tool-stream.json"
CASES = (
    "cut",
    "late",
    "wrongIndex",
    "noUsage",
    "revoked",
    "otherTool",
    "otherSample",
    "quota",
    "answerLost",
    "disagree",
    "duplicate",
    "complete",
)
PROVIDERS: tuple[CloudProvider, ...] = ("openai", "deepseek", "qwen")


def rows(
    provider: CloudProvider, *, name: str = "recheck_costs", args: str = '{"sample":"B-SIX/v1"}'
) -> list[dict]:
    terminal = json.loads(fixture(provider, "tool"))
    parts = (args[:4], args[4:11], args[11:])
    if provider == "openai":
        base = {key: terminal[key] for key in ("id", "model", "object")}
        opened = dict(
            type="function_call",
            name=name,
            id="fc_synthetic_1",
            call_id="B-SIX-costs-1",
            arguments="",
        )
        closed = dict(opened, arguments=args)
        terminal["output"] = [closed]
        ref = dict(output_index=0, item_id=opened["id"])
        events = [
            dict(type="response.created", response=dict(base, status="in_progress")),
            dict(type="response.in_progress", response=dict(base, status="in_progress")),
            dict(type="response.output_item.added", output_index=0, item=opened),
            *(dict(type="response.function_call_arguments.delta", **ref, delta=p) for p in parts),
            dict(type="response.function_call_arguments.done", **ref, arguments=args),
            dict(type="response.output_item.done", output_index=0, item=closed.copy()),
            dict(type="response.completed", response=terminal),
        ]
        return [dict(event, sequence_number=n) for n, event in enumerate(events)]

    header = {
        "model": terminal["model"],
        "object": "chat.completion.chunk",
        "id": terminal["id"],
        "created": 1798765197,
        "system_fingerprint": "synthetic-v1" if provider == "deepseek" else None,
    }

    def chunk(change: dict, reason: str | None = None) -> dict:
        return dict(
            header,
            usage=None,
            choices=[dict(index=0, delta=change, finish_reason=reason, logprobs=None)],
        )

    head = dict(
        index=0, id="B-SIX-costs-1", type="function", function=dict(name=name, arguments="")
    )
    events = [
        chunk(dict(role="assistant", content=None, tool_calls=[head])),
        *(chunk(dict(tool_calls=[dict(index=0, function=dict(arguments=p))])) for p in parts),
        chunk({}, "tool_calls"),
    ]
    if provider == "deepseek":
        events[-1]["usage"] = dict(
            terminal["usage"],
            prompt_cache_hit_tokens=48,
            prompt_cache_miss_tokens=112,
            prompt_tokens_details={"cached_tokens": 48},
        )
    else:
        events.append(dict(header, usage=terminal["usage"], choices=[]))
    return events


def wire(provider: CloudProvider, items: list[dict]) -> bytes:
    return responses.wire(items) if provider == "openai" else chat.wire(items)


def verdict(provider: CloudProvider, *, disagree: bool = False) -> bytes:
    raw = wire(provider, responses.events() if provider == "openai" else chat.rows(provider))
    return raw.replace(b"420", b"421") if disagree else raw


def start(provider: CloudProvider) -> StreamingRehearsal:
    run = StreamingRehearsal(Grant(provider, MODELS[provider]))
    send(run, "tool")
    return run


def send(run: StreamingRehearsal, stage: Stage) -> None:
    run.reserve(stage)
    if not run.dispatch(stage):
        raise ValueError("重复请求")


def receive(run: StreamingRehearsal, stage: Stage, raw: bytes, *, repeat: bool = False) -> Packet:
    packet = run.complete(stage, [raw[:3], raw[3:41], raw[41:]])
    if packet is None:
        raise ValueError("缺少回执")
    if repeat and run.complete(stage, [raw]) is not None:
        raise ValueError("重复回执")
    return packet


def exercise(provider: CloudProvider, case: str) -> dict:
    if case not in CASES:
        raise ValueError("未登记的演练")
    run = start(provider)
    events = rows(provider)
    if case == "otherTool":
        events = rows(provider, name="unlisted")
    if case == "otherSample":
        events = rows(provider, args='{"sample":"B-SIX/v2"}')
    if case == "wrongIndex":
        if provider == "openai":
            events[4]["output_index"] = 1
        else:
            events[2]["choices"][0]["delta"]["tool_calls"][0]["index"] = 1
    if case == "noUsage":
        final = events[-1]["response"] if provider == "openai" else events[-1]
        final["usage"] = None
    raw = wire(provider, events)
    replay = case == "duplicate"
    try:
        if case in ("cut", "late"):
            try:
                receive(run, "tool", raw[: raw.rindex(b"data:")])
            except ProbeError:
                if case == "late":
                    receive(run, "tool", raw)
            else:
                raise ValueError("缺少终态时接受了工具调用")
        else:
            call = receive(run, "tool", raw, repeat=replay)
            if case == "revoked":
                run.grant = replace(run.grant, research=False)
            run.calculate(call)
            if case == "quota":
                run.grant = replace(run.grant, short=Quota(5, 3, 1))
            send(run, "verdict")
            answer = verdict(provider, disagree=case == "disagree")
            if case == "answerLost":
                answer = answer[:-1]
            packet = receive(run, "verdict", answer, repeat=replay)
            run.adopt(packet)
    except (Blocked, ProbeError):
        if case in ("complete", "duplicate", "late"):
            raise
    summary = run.summary("normal", "completed" if run.adopted else "pending", "合成数据")
    return {
        **{
            k: summary[k]
            for k in (
                "requests",
                "toolCalls",
                "usageTokens",
                "pending",
                "duplicateReceipts",
                "externalRequests",
                "spentFen",
                "localFallback",
            )
        },
        "verified": run.adopted,
    }


def report() -> dict:
    return {p: {k: exercise(p, k) for k in CASES} for p in PROVIDERS}


if __name__ == "__main__":
    print(json.dumps(report(), indent=2, ensure_ascii=False))
