"""Fictional DeepSeek and Qwen Chat streams. All input bytes are created locally."""

import json
from dataclasses import replace

from services.research.model_protocol import ProbeError
from services.research.p2_chat import ChatProvider, ChatRehearsal
from services.research.pilot_cloud import Blocked, Grant
from services.research.pilot_protocol import MODELS, fixture
from services.research.policy import Quota

PROVIDERS: tuple[ChatProvider, ...] = ("deepseek", "qwen")
CASES = (
    "verified",
    "no_grant",
    "quota",
    "revoked",
    "stopped",
    "duplicate",
    "cut",
    "late",
    "missing_usage",
    "length",
    "mismatch",
    "forbidden",
)


def rows(provider: ChatProvider) -> list[dict]:
    final = json.loads(fixture(provider, "verdict"))
    text = final["choices"][0]["message"]["content"]
    usage = final["usage"]
    header = {
        "model": MODELS[provider],
        "object": "chat.completion.chunk",
        "id": final["id"],
        "created": 1798765200,
        "system_fingerprint": "synthetic-v1" if provider == "deepseek" else None,
    }

    def part(delta: dict, reason: str | None = None) -> dict:
        return dict(
            header,
            usage=None,
            choices=[dict(index=0, delta=delta, finish_reason=reason, logprobs=None)],
        )

    response = [
        part(dict(role="assistant", content="")),
        part(dict(content=text[:22])),
        part(dict(content=text[22:])),
        part(dict(content=""), "stop"),
    ]
    if provider == "deepseek":
        response[-1]["usage"] = dict(
            usage,
            prompt_cache_hit_tokens=60,
            prompt_cache_miss_tokens=160,
            prompt_tokens_details={"cached_tokens": 60},
        )
    else:
        response.append(dict(header, usage=usage, choices=[]))
    return response


def wire(items: list[dict], *, done: bool = True) -> bytes:
    result = [": 合成回执 · 仅作复算\r\n\r\n"]
    for item in items:
        result.append(f"data: {json.dumps(item, ensure_ascii=False)}\r\n\r\n")
    if done:
        result.append("data: [DONE]\r\n\r\n")
    return "".join(result).encode("utf-8")


def begin(run: ChatRehearsal) -> None:
    run.reserve("tool")
    if not run.dispatch("tool"):
        raise ValueError("测试读数请求被重复登记")
    packet = run.settle("tool", fixture(run.provider, "tool"))
    if packet is None:
        raise ValueError("缺少测试工具回执")
    run.calculate(packet)
    run.reserve("verdict")


def exercise(provider: ChatProvider, case: str) -> dict:
    if provider not in PROVIDERS or case not in CASES:
        raise ValueError("未知的测试条件")
    grant = Grant(provider, MODELS[provider], credential=case != "no_grant")
    if case == "quota":
        grant = replace(grant, weekly=Quota(10, 8, 1))
    run = ChatRehearsal(grant)
    try:
        begin(run)
        if case == "revoked":
            run.grant = replace(grant, research=False)
        if not run.dispatch("verdict"):
            raise ValueError("合成续问被重复登记")
        if case == "stopped":
            run.stopped = True
        events = rows(provider)
        if case == "missing_usage":
            events[-1]["usage"] = None
        if case == "length":
            events[3]["choices"][0]["finish_reason"] = "length"
        if case == "forbidden":
            events[2]["choices"][0]["delta"]["tool_calls"] = []
        raw = wire(events, done=case not in ("cut", "late"))
        if case == "mismatch":
            raw = raw.replace(b"420", b"421")
        try:
            packet = run.complete([raw])
        except ProbeError:
            if case != "late":
                raise
            packet = run.complete([wire(events)])
        if packet is None:
            raise ValueError("首次终态不能重复")
        if case == "duplicate" and run.complete([raw]) is not None:
            raise ValueError("重复计入测试回执")
        run.adopt(packet)
        state = "verified"
    except Blocked:
        state = "accounted_only" if run.stopped else "paused"
    except ProbeError as err:
        state = "mismatch" if err.code == "mismatch" else "pending"
    stats = run.summary("normal", "completed" if run.adopted else "paused", "合成演练")
    return {
        "state": state,
        "verified": run.adopted,
        **{
            k: stats[k]
            for k in (
                "requests",
                "toolCalls",
                "pending",
                "usageTokens",
                "duplicateReceipts",
                "spentFen",
                "externalRequests",
                "localFallback",
            )
        },
    }


def report() -> dict:
    return {p: {case: exercise(p, case) for case in CASES} for p in PROVIDERS}


if __name__ == "__main__":
    print(json.dumps(report(), ensure_ascii=False, sort_keys=True, indent=2))
