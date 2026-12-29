import json
import re

import pytest

from services.research import model_probe, model_protocol
from tests.performance.model_sweep import MAX_ROUNDS, amounts, evaluate


def test_frozen_corpus_and_controls_never_open_a_connection(monkeypatch):
    def refuse(*args, **kwargs):
        pytest.fail("offline controls must not open sockets")

    monkeypatch.setattr(model_probe, "HTTPConnection", refuse)
    cases = amounts(MAX_ROUNDS)
    assert amounts(2) == cases[:2] == [(189185, 286775), (906211, 906210)]
    values = {v for pair in cases for v in pair}
    assert len(values) == 64 and min(values) < 0 < max(values) and 0 in values
    assert values.isdisjoint((123400, 105600))
    for bad in (-1, 0, True, 2.0, MAX_ROUNDS + 1):
        with pytest.raises(ValueError):
            amounts(bad)
    assert evaluate(MAX_ROUNDS) == {
        "seed": 20261229,
        "planned_pairs": 32,
        "accepted_controls": 64,
        "rejected_constant_answers": 64,
        "network": "off",
    }


@pytest.mark.parametrize("mode", ["extract", "hardcoded", "denied"])
def test_varied_prompt_reaches_the_adapter_and_restores_the_desktop_examples(mode, monkeypatch):
    original = model_protocol._FILINGS
    seen = []

    def wire(port, deadline, path, body=None):
        if mode == "denied":
            raise model_protocol.ProbeError("denied")
        if path == "/v1/models":
            item = {
                "object": "model",
                "owned_by": "llamacpp",
                "id": "local-test",
                "meta": {"n_params": 128, "size": 32},
            }
            return json.dumps({"object": "list", "data": [item]}).encode()
        assert path == "/v1/chat/completions"
        prompt = body["messages"][0]["content"]
        match = re.search(r"source=([AB]), value=(-?\d+), unit=分", prompt)
        assert match
        citation, number = match.groups()
        seen.append(int(number))
        if mode == "hardcoded":
            number = 123400 if citation == "A" else 105600
        content = json.dumps({"source": citation, "value": int(number), "unit": "分"})
        choice = {
            "index": 0,
            "finish_reason": "stop",
            "message": {"role": "assistant", "content": content},
        }
        return json.dumps(
            {
                "object": "chat.completion",
                "model": "local-test",
                "choices": [choice],
                "id": f"item-{len(seen)}",
                "usage": {"prompt_tokens": 28, "completion_tokens": 7, "total_tokens": 35},
            }
        ).encode()

    monkeypatch.setattr(model_probe, "_exchange", wire)
    report = evaluate(12, run_local=True, model="local-test")
    assert model_protocol._FILINGS is original
    if mode == "extract":
        assert seen == [v for pair in amounts(12) for v in pair]
        assert report["verified_pairs"] == 12
        assert report["verified_input_tokens"] == 28 * 24
        assert report["verified_output_tokens"] == 7 * 24
        assert report["failures"] == {}
    elif mode == "hardcoded":
        assert seen == [first for first, _ in amounts(12)]
        assert report["failures"] == {"mismatch": 12}
        assert report["verified_pairs"] == 0 and report["verified_pair_ms"] is None
    else:
        assert not seen and report["attempted_pairs"] == 1
        assert report["failures"] == {"denied": 1}
