"""Build one sealed D20 teaching tape and a separate oracle for the renderer."""

import argparse
import json
from itertools import combinations
from pathlib import Path

from packages.contracts.pilot_research import CloudProvider
from services.research.p2_benchmark import PROVIDERS, Delivery, Task
from services.research.p2_benchmark_score import SCENARIOS, STOPS, compare, snapshot
from services.research.p2_pairing import announcement, fixture, interventions, opening
from services.research.p2_stream import INDEX
from services.research.pilot_protocol import fixture as envelope
from tests.performance.p2_chat import rows, wire

ROOT = Path(__file__).resolve().parents[2]
TAPE = ROOT / "docs/evidence/p2/benchmark.json"
ORACLE = ROOT / "tests/contracts/benchmark-result.json"
# Published fixtures A and B remain unchanged. Third synthetic lead, no API.
_C = (100, 156, 115, -70, 0, 200, -110, 50, 40, 105, 807, -9, 80, 380, None, 103, 360, 500, 1, 203)


def payload(task: Task, answer: object) -> str:
    return json.dumps(
        {**task.identity(), "netFen": answer}, separators=(",", ":"), ensure_ascii=False
    )


def stream(task: Task, body: str, fault: str = "") -> bytes:
    return answer_stream(task.provider, body, fault)


def answer_stream(p: CloudProvider, body: str, fault: str = "") -> bytes:
    split = min(9, max(1, len(body) - 1))
    if p == "openai":
        final = json.loads(envelope(p, "verdict"))
        final["output"][0]["content"][0]["text"] = body
        initial = {k: final[k] for k in ("id", "model", "object")}
        parts = [
            {"type": "response.created", "response": dict(initial, status="in_progress")},
            {"type": "response.output_text.delta", **INDEX, "delta": body[:split]},
            {"type": "response.output_text.delta", **INDEX, "delta": body[split:]},
            {"type": "response.output_text.done", **INDEX, "text": body},
            {"type": "response.completed", "response": final},
        ]
        if fault == "model":
            final["model"] += ".changed"
        if fault == "usage":
            final["usage"]["total_tokens"] += 1
        if fault == "cut":
            parts.pop()
        return wire([dict(x, sequence_number=i) for i, x in enumerate(parts)], done=False)
    messages = rows(p)
    for idx, text in ((1, body[:split]), (2, body[split:])):
        messages[idx]["choices"][0]["delta"]["content"] = text
    if fault == "model":
        messages[-1]["model"] += ".changed"
    if fault == "usage":
        messages[-1]["usage"]["total_tokens"] += 1
    return wire(messages, done=fault != "cut")


def archive() -> tuple[Delivery, ...]:
    result = []
    for row in fixture():
        k = Task(row.channel, row.number)
        lag = int((row.received - opening(k.number)).total_seconds())
        result.append(Delivery(k, lag, stream(k, payload(k, row.net_fen))))
    audit = Task("openai", 2, "reviewer")
    result.append(Delivery(audit, 25, stream(audit, payload(audit, 156))))
    for i, value in enumerate(_C, 1):
        if value is None:
            continue
        k = Task("qwen", i)
        body = payload(k if i != 4 else Task("qwen", 5), value)
        fault = {3: "cut", 6: "model", 8: "usage"}.get(i, "")
        transcript = stream(k, body, fault)
        result.append(Delivery(k, 60 if i == 16 else 45, transcript))
        if i == 10:
            result.append(Delivery(k, 65, stream(k, payload(k, 106))))
        if i == 12:
            result.append(Delivery(k, 75, transcript))
    return tuple(sorted(result, key=lambda r: (r.arrived, r.task.number, r.task.provider)))


def tape(events: tuple[Delivery, ...]) -> dict:
    # Give repeated bytes the same small local number. Never publish raw replies.
    ledger = []
    copies: dict[tuple[Task, bytes], int] = {}
    for d in events:
        stamp = copies.setdefault((d.task, d.transcript), len(copies) + 1)
        r = d.inspect()
        ledger.append(
            dict(
                channel=d.task.provider,
                role=d.task.role,
                number=d.task.number,
                seconds=d.seconds,
                stamp=stamp,
                state=r.state,
                tokens=r.tokens,
                answer=r.answer,
            )
        )
    baseline = opening(1)
    return {
        "facts": [announcement(i) for i in range(1, 21)],
        "events": ledger,
        "exposures": [
            dict(
                channel=e.recipient,
                cause=e.cause,
                start=int((e.start - baseline).total_seconds()),
                end=int((e.end - baseline).total_seconds()),
            )
            for e in interventions()
        ],
    }


def results(events: tuple[Delivery, ...]) -> dict:
    data = {}
    for scenario in SCENARIOS:
        for minute in STOPS:
            cells = snapshot(
                events, minute, scenario, interventions() if scenario == "exposed" else ()
            )
            for a, b in combinations(PROVIDERS, 2):
                if scenario == "disjoint" and (a, b) != ("openai", "deepseek"):
                    continue
                data[f"{scenario}/{minute}/{a}/{b}"] = compare(cells, a, b)
    return data


def render(data: dict | list) -> str:
    return json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    opt = parser.parse_args()
    events = archive()
    result = results(events)
    for file, body in ((TAPE, tape(events)), (ORACLE, result)):
        encoded = render(body)
        if opt.write:
            file.write_text(encoded, encoding="utf-8")
        if file.read_text(encoding="utf-8") != encoded:
            raise SystemExit("合成回执或期望结果不匹配")
    print(len(events), "deliveries", len(result), "panels")
    for key, r in result.items():
        if "/20/" in key:
            print(key, r["common"], r["outcomes"], r["left"]["timely"], r["right"]["timely"])


if __name__ == "__main__":
    main()
