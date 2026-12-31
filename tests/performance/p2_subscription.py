"""Fixed plan-usage test: no transport, credential, user data, account or service."""

import json
from dataclasses import asdict, replace

from services.research.model_protocol import parse_object
from services.research.p2_stream import INDEX
from services.research.p2_subscription import PIN, Access, Result, consent_fixture, rehearse
from services.research.pilot_protocol import fixture
from services.research.policy import Quota

CATALOGUE = json.dumps(
    {
        "models": [
            {"slug": "hidden-synthetic", "visibility": "hide"},
            {"slug": "other-synthetic", "visibility": "list", "display_name": "合成备选"},
            {"slug": PIN, "visibility": "list", "display_name": "合成核对版本"},
        ]
    }
).encode()


def events() -> list[dict]:
    terminal = parse_object(fixture("openai", "verdict"))
    text = terminal["output"][0]["content"][0]["text"]
    base = {key: terminal[key] for key in ("id", "model", "object")}
    return [
        dict(
            sequence_number=0, type="response.created", response={**base, "status": "in_progress"}
        ),
        dict(sequence_number=1, type="response.output_text.delta", **INDEX, delta=text[:24]),
        dict(sequence_number=2, type="response.output_text.delta", **INDEX, delta=text[24:]),
        dict(sequence_number=3, type="response.output_text.done", **INDEX, text=text),
        dict(sequence_number=4, type="response.completed", response=terminal),
    ]


def failed(code: str) -> list[dict]:
    start, *middle, _ = events()
    return [
        start,
        *middle,
        dict(
            type="response.failed",
            sequence_number=4,
            response={**start["response"], "status": "failed", "error": {"code": code}},
        ),
    ]


def wire(rows: list[dict]) -> bytes:
    raw = [": 观潮 · 合成流\r\n\r\n"]
    for item in rows:
        raw.append(f"event: {item['type']}\r\ndata: {json.dumps(item, ensure_ascii=False)}\r\n\r\n")
    return "".join(raw).encode("utf-8")


def exercise() -> dict[str, Result]:
    grant = consent_fixture()
    raw = wire(events())
    # One byte per transport chunk splits both multibyte glyphs and CR/LF.
    chunks = tuple(raw[i : i + 1] for i in range(len(raw)))
    vm = replace(
        grant,
        host="test-private-vm",
        channel=replace(grant.channel, location="server", background=True),
    )
    depleted = replace(grant, channel=replace(grant.channel, weekly=Quota(9, 8, 1)))
    missing = replace(grant, models=(replace(grant.models[0], version=None),))
    return {
        "default": rehearse(Access(), CATALOGUE, chunks),
        "identityOnly": rehearse(replace(grant, scopes=frozenset()), CATALOGUE, chunks),
        "unapprovedVm": rehearse(vm, CATALOGUE, chunks),
        "noWeeklyAllowance": rehearse(depleted, CATALOGUE, chunks),
        "versionMissing": rehearse(missing, CATALOGUE, chunks),
        "complete": rehearse(grant, CATALOGUE, chunks),
        "lostTerminal": rehearse(grant, CATALOGUE, [wire(events()[:-1])]),
        "lateLimit": rehearse(
            grant, CATALOGUE, [wire(failed("subscription_sharing_usage_limit_exceeded"))]
        ),
        "lateUnknown": rehearse(
            grant, CATALOGUE, [wire(failed("subscription_sharing_usage_unavailable"))]
        ),
        "stopped": rehearse(grant, CATALOGUE, chunks, on_receipt=replace(grant, stopped=True)),
        "expired": rehearse(grant, CATALOGUE, chunks, finish=grant.until),
    }


if __name__ == "__main__":
    print(json.dumps({k: asdict(v) for k, v in exercise().items()}, indent=2))
