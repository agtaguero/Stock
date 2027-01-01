import json
from copy import deepcopy
from dataclasses import replace

import pytest

from services.research.model_protocol import MAX_BYTES, ProbeError
from services.research.p2_chat import ChatRehearsal, normalize
from services.research.pilot_cloud import Blocked, Grant
from services.research.pilot_protocol import MODELS, fixture
from tests.performance.p2_chat import CASES, PROVIDERS, begin, report, rows, wire


def test_only_fully_checked_and_accounted_paths_admit_the_sealed_verdict():
    result = report()
    assert list(result) == list(PROVIDERS)
    assert result["deepseek"] == result["qwen"]
    labels = {
        "verified": ["verified", "duplicate"],
        "paused": ["no_grant", "quota", "revoked"],
        "pending": ["cut", "missing_usage", "length", "forbidden"],
        "accounted_only": ["stopped", "late"],
        "mismatch": ["mismatch"],
    }
    assert sorted(c for v in labels.values() for c in v) == sorted(CASES)
    for case, item in result["qwen"].items():
        assert case in labels[item["state"]]
        assert item["verified"] == (case in labels["verified"])
        assert item["pending"] == int(case in labels["pending"])
        sent = 0 if case == "no_grant" else 1 if case in ("quota", "revoked") else 2
        assert item["requests"] == sent
        assert item["toolCalls"] == int(sent > 0)
        assert item["usageTokens"] == 200 * (sent > 0) + 270 * (sent == 2 and not item["pending"])
        assert item["duplicateReceipts"] == int(case == "duplicate")
        assert not item["localFallback"] and item["spentFen"] == item["externalRequests"] == 0


@pytest.mark.parametrize("provider", PROVIDERS)
def test_all_single_splits_and_one_byte_delivery(provider):
    raw = wire(rows(provider))
    answer = normalize(provider, [raw])
    assert json.loads(answer.wire) == json.loads(fixture(provider, "verdict"))
    assert answer.cached == (60 if provider == "deepseek" else None)
    for i in range(len(raw) + 1):
        assert normalize(provider, [raw[:i], raw[i:]]) == answer
    assert normalize(provider, (bytes([b]) for b in raw)) == answer
    assert normalize(provider, [raw.replace(b"\r\n", b"\n")]) == answer


@pytest.mark.parametrize("provider", PROVIDERS)
def test_grammar_rejects_wrong_event_types_duplicate_keys_and_incomplete_delivery(provider):
    raw = wire(rows(provider))
    for broken in (
        raw[:-1],
        raw + b"data: [DONE]\n\n",
        raw + b"event: unexpected\n\n",
        raw.split(b"data: [DONE]")[0],
        b"data: [DONE]\r\n\r\n",
        raw.replace(b"data: {", b"event: response.completed\ndata: {", 1),
        raw.replace(b"data: {", b'data: {"model":"other",', 1),
        b"data: " + b"y" * 16385 + b"\n\n",
        b" " * (MAX_BYTES + 1),
        raw.replace(b"data:", b"data: \xff", 1),
        b"data: []\n\n",
        b"data: null\n\n",
        b": \xff\n\n" + raw,
    ):
        with pytest.raises(ProbeError):
            normalize(provider, [broken])


def _break(items):
    def patch(i, **change):
        result = deepcopy(items)
        result[i].update(change)
        return result

    def choice(i, **change):
        result = deepcopy(items)
        result[i]["choices"][0].update(change)
        return result

    for bad in (
        "tool_calls",
        "length",
        "content_filter",
        "insufficient_system_resource",
        "aborted",
        False,
    ):
        yield choice(3, finish_reason=bad)
    for key, value in [("index", False), ("index", 1), ("logprobs", {}), ("extra", 1)]:
        yield choice(1, **{key: value})
    for delta in (
        None,
        {},
        {"role": "system", "content": "text"},
        {"content": "", "tool_calls": []},
        {"reasoning_content": "not an answer"},
        {"content": True},
        {"content": "a" * 8200},
    ):
        yield choice(1, delta=delta)
    yield choice(0, delta={"content": ""})
    yield choice(3, delta={"content": "more"})
    for change in (
        dict(created=True),
        dict(created=1),
        dict(id="someone_else"),
        dict(system_fingerprint="moved"),
        dict(model="other"),
        dict(object="chat.completion"),
        dict(choices=[]),
        dict(usage={}),
        dict(error={}),
        dict(choices=items[1]["choices"] * 2),
    ):
        yield patch(1, **change)
    for name, bad in (
        ("prompt_tokens", True),
        ("completion_tokens", 1.0),
        ("total_tokens", 271),
        ("prompt_tokens", 0),
        ("extra", False),
    ):
        yield patch(-1, usage={**items[-1]["usage"], name: bad})
    yield [*items, items[-1]]
    yield items[:-1]
    yield [items[0], items[3], *items[4:]]
    yield [*items, items[2]]


@pytest.mark.parametrize("provider", PROVIDERS)
def test_no_mixed_identity_truncated_decision_extra_instruction_or_missing_usage(provider):
    for sample in _break(rows(provider)):
        with pytest.raises(ProbeError):
            normalize(provider, [wire(sample)])
    mixed = rows(provider)
    other = "deepseek" if provider == "qwen" else "qwen"
    # Try another provider's terminal layout with the correct identity and counters.
    if provider == "qwen":
        mixed[3]["usage"] = rows(other)[-1]["usage"]
        mixed.pop()
    else:
        mixed[3]["usage"] = None
        mixed.append({**mixed[3], "usage": rows(other)[-1]["usage"], "choices": []})
    with pytest.raises(ProbeError):
        normalize(provider, [wire(mixed)])


@pytest.mark.parametrize("provider", PROVIDERS)
def test_stream_completion_precedes_accounting_and_preserves_usage_errors(provider):
    items = rows(provider)
    items[-1]["usage"]["total_tokens"] += 1
    raw = wire(items)
    with pytest.raises(ProbeError) as invalid:
        normalize(provider, [raw])
    assert invalid.value.code == "usage"
    with pytest.raises(ProbeError) as unfinished:
        normalize(provider, [raw[: raw.rindex(b"data: [DONE]")]])
    assert unfinished.value.code == "incomplete"


@pytest.mark.parametrize("bad", [True, -1, 20, 60.0])
def test_inconsistent_cache_fields_and_cache_based_replay_conflict(bad):
    items = rows("deepseek")
    items[-1]["usage"]["prompt_cache_hit_tokens"] = bad
    with pytest.raises(ProbeError) as invalid:
        normalize("deepseek", [wire(items)])
    assert invalid.value.code == "malformed"


@pytest.mark.parametrize("provider", PROVIDERS)
def test_dispatch_pins_body_provider_version_and_terminal(provider):
    def forbidden():
        raise AssertionError("must not consume a single byte")
        yield b""

    grant = Grant(provider, MODELS[provider])
    run = ChatRehearsal(grant)
    with pytest.raises(Blocked):
        run.complete(forbidden())
    begin(run)
    first, second = (json.loads(run.tickets[s].body) for s in ("tool", "verdict"))
    assert first["stream"] is False and "stream_options" not in first
    assert second["stream"] is True and second["stream_options"] == {"include_usage": True}
    assert all(b["model"] == MODELS[provider] and b["max_tokens"] == 128 for b in (first, second))
    assert "tools" not in second
    assert run.dispatch("verdict")
    with pytest.raises(Blocked):
        run.settle("verdict", fixture(provider, "verdict"))
    answer = run.complete([wire(rows(provider))])
    assert answer is not None and answer.tokens == 270
    assert not run.dispatch("verdict")
    run.grant = replace(grant, revision=2)
    with pytest.raises(Blocked):
        run.adopt(answer)
    assert not run.adopted
    run.grant = grant
    conflicting = rows(provider)
    if provider == "deepseek":
        detail = conflicting[-1]["usage"]
        detail["prompt_cache_hit_tokens"] = 40
        detail["prompt_cache_miss_tokens"] = 180
        detail["prompt_tokens_details"]["cached_tokens"] = 40
    else:
        for item in conflicting:
            item["created"] += 1
    with pytest.raises(Blocked, match="冲突"):
        run.complete([wire(conflicting)])
    with pytest.raises(Blocked, match="冲突"):
        run.adopt(answer)
    assert run.tickets["verdict"].tokens == 270 and not run.adopted


@pytest.mark.parametrize("provider", PROVIDERS)
def test_transport_loss_after_complete_text_permits_only_reconciliation(provider):
    def partial():
        yield wire(rows(provider), done=False)
        raise TimeoutError("do not log this")

    run = ChatRehearsal(Grant(provider, MODELS[provider]))
    begin(run)
    assert run.dispatch("verdict")
    with pytest.raises(ProbeError) as err:
        run.complete(partial())
    assert "do not log" not in str(err.value)
    assert run.stopped and not run.dispatch("verdict")
    answer = run.complete([wire(rows(provider))])
    assert answer is not None and answer.tokens == 270
    with pytest.raises(Blocked):
        run.adopt(answer)
    assert not run.adopted


def test_no_cross_provider_fallback():
    with pytest.raises(Blocked):
        ChatRehearsal(Grant("openai", MODELS["openai"]))
    with pytest.raises(ProbeError):
        normalize("qwen", [wire(rows("deepseek"))])
