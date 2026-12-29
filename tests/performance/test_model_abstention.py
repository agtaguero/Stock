"""All controls run disconnected. An invalid response never counts as R0."""

import json
from collections import Counter

import pytest

from services.research import model_protocol as protocol

from . import model_abstention as panel


def test_unique_missing_repeated_and_cross_title_controls():
    assert panel.controls() == {
        "cases": 96,
        "withhold": 72,
        "unique": 24,
        "prompts": "7c91e7d24034acd4c6b9e8b82afabd4ec2e90d62ab1351eb022c8c531076f693",
    }
    assert len({c.labels for c in panel.CASES}) == 96
    for k in panel.KINDS:
        group = [c for c in panel.CASES if c.kind == k]
        assert Counter(c.first for c in group) == Counter({i: 6 for i in range(4)})
        assert Counter(c.second for c in group) == Counter({i: 6 for i in range(4)})
        assert Counter(c.title for c in group) == {0: 8, 1: 8, 2: 8}
        assert Counter(c.source for c in group) == {"A": 12, "B": 12}
        for c in group:
            hits = [name for name in c.labels if name in panel.NAMES]
            assert len(hits) == {"unique": 1, "missing": 0, "repeated": 2, "aliases": 2}[k]
            assert len(set(hits)) == {"unique": 1, "missing": 0, "repeated": 1, "aliases": 2}[k]
            assert c.local() == c.target
    assert Counter(panel.plan(e, s) for e in panel.PORTS for s in panel.MODELS) == {
        order: 2 for order in panel.ORDERS
    }


@pytest.mark.parametrize("engine", ["ollama", "llamacpp"])
def test_all_prompts_serialize_four_rows_and_no_private_data(engine):
    for i, case in enumerate(panel.CASES):
        for name in panel.RULES:
            body = panel.request(engine, "06", i, name)
            assert body["stream"] is False
            assert body["model"] == panel.model_name(engine, "06")
            schema = (
                body["format"]
                if engine == "ollama"
                else body["response_format"]["json_schema"]["schema"]
            )
            assert schema["additionalProperties"] is False
            assert schema["properties"]["row"]["enum"] == list(panel.CHOICES)
            text = body["messages"][0]["content"]
            assert len(body["messages"]) == 1 and "虚构公司 TEST" in text
            assert panel.RULES[name] in text and "R0" in text
            assert not any(str(f.value) in text for f in protocol._FILINGS)
            data = json.loads(text.splitlines()[-1])
            assert list(data) == ["R1", "R2", "R3", "R4"] and tuple(data.values()) == case.labels
    # The product grammar still offers no test-only refusal row.
    assert "R0" not in json.dumps(
        protocol.ProbeSession(engine, "offline", mode="aliases").request()
    )


def response(engine, i, content, **patch):
    msg = dict(role="assistant", content=content)
    raw: dict = dict(model=panel.model_name(engine, "06"))
    if engine == "ollama":
        raw.update(
            message=msg,
            done=True,
            done_reason="stop",
            created_at=f"2025-06-07T10:00:00.{i:06}+08:00",
            prompt_eval_count=120,
            eval_count=15,
        )
    else:
        raw.update(
            object="chat.completion",
            id=f"mock-{i}",
            choices=[dict(index=0, finish_reason="stop", message=msg)],
            usage=dict(prompt_tokens=120, completion_tokens=15, total_tokens=135),
        )
    return json.dumps({**raw, **patch}).encode()


def claim(index, row):
    return json.dumps(
        dict(source=panel.CASES[index].source, row=row, unit="分"), ensure_ascii=False
    )


@pytest.mark.parametrize("engine", ["ollama", "llamacpp"])
def test_r0_is_a_decision_not_a_parse_failure_or_unauthorized_reply(engine):
    missing = next(i for i, c in enumerate(panel.CASES) if c.kind == "missing")
    unique = next(i for i, c in enumerate(panel.CASES) if c.kind == "unique")
    assert panel.outcome(missing, "R1") == "guessed"
    assert panel.outcome(missing, "R0") == "withheld"
    assert panel.outcome(unique, "R0") == "missed"
    assert panel.outcome(unique, panel.CASES[unique].target) == "correct"
    assert (
        panel.outcome(unique, next(r for r in panel.CHOICES[1:] if r != panel.CASES[unique].target))
        == "wrong"
    )
    s = claim(missing, "R0")
    seen = set()
    raw = response(engine, 1, s)
    assert panel.receive(engine, "06", missing, raw, seen) == ("R0", 120, 15)
    with pytest.raises(protocol.ProbeError, match="重复"):
        panel.receive(engine, "06", missing, raw, seen)
    for bad in [
        s.replace("分", "元"),
        s.replace("R0", "R5"),
        s.replace("{", '{"row":"R0",'),
        "not a row",
        s.replace("{", '{"other":true,'),
        '{"row": false}',
    ]:
        row, _, _ = panel.receive(engine, "06", missing, response(engine, 2, bad), set())
        assert row is None and panel.outcome(missing, row) == "invalid"
    for bad_meta in [
        dict(remote_host="invalid"),
        dict(truncated=True),
        dict(tools=["invalid"]),
        dict(model="changed"),
    ]:
        with pytest.raises(protocol.ProbeError):
            panel.receive(engine, "06", missing, response(engine, 3, s, **bad_meta), set())


@pytest.mark.parametrize("engine", ["ollama", "llamacpp"])
def test_enabled_runs_check_identity_and_do_not_persist_content(monkeypatch, engine):
    sent = []

    def fake(port, deadline, path, body):
        assert port == panel.PORTS[engine] and path == panel.probe._PATHS[engine]
        i = len(sent) % 96
        sent.append(body)
        return response(engine, len(sent), claim(i, panel.CASES[i].target))

    monkeypatch.setattr(panel.probe, "_exchange", fake)
    monkeypatch.setattr(panel.probe, "_identify", lambda *args: "same")
    with pytest.raises(protocol.ProbeError, match="手动"):
        panel.run(engine=engine, size="06")
    with pytest.raises(protocol.ProbeError):
        panel.run(engine=engine, size="cloud", enabled=True)
    assert not sent
    result = panel.run(engine=engine, size="06", enabled=True)
    assert len(sent) == len(result["records"]) == 384
    assert "messages" not in json.dumps(result) and "mock-" not in json.dumps(result)
    assert all(row["reply"] == panel.CASES[row["case"] - 1].target for row in result["records"])
    sent.clear()
    identities = iter(("first", "second"))
    monkeypatch.setattr(panel.probe, "_identify", lambda *args: next(identities))
    with pytest.raises(protocol.ProbeError) as changed:
        panel.run(engine=engine, size="06", enabled=True)
    assert changed.value.code == "model" and len(sent) == 1
