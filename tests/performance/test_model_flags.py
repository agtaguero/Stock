"""Exercise protocol checks and score the fixed catalogues without loading a model."""

import json
from collections import Counter
from itertools import product

import pytest

from services.research.model_protocol import ProbeError
from tests.performance import model_abstention as base
from tests.performance import model_flags as panel
from tests.performance.test_model_abstention import response


def test_unseen_catalogues_pack_balanced_sets_without_relabelling_duplicates():
    assert panel.controls() == {
        "cases": 96,
        "sets": 24,
        "prompts": "a0a7d86937e161e60aaa1ecf437326928613fc6758eaede73057fd5b29cb4589",
    }
    assert set(panel.DECOYS).isdisjoint({*base.DECOYS, *base.NAMES})
    for kind in base.KINDS:
        batch = [c for c in panel.CASES if c.kind == kind]
        assert Counter(c.source for c in batch) == {"A": 12, "B": 12}
        assert Counter(c.first for c in batch) == Counter({k: 6 for k in range(4)})
        assert Counter(c.second for c in batch) == Counter({k: 6 for k in range(4)})
        assert Counter(c.title for c in batch) == {0: 8, 1: 8, 2: 8}
        for c in batch:
            assert c.first != c.second
            assert (
                panel.expected(c).count("1")
                == {"unique": 1, "missing": 0, "aliases": 2, "repeated": 2}[kind]
            )
            assert panel.decision("flags", panel.expected(c)) == c.target == c.local()
            assert (len(set(c.labels)) < 4) == (kind == "repeated")
    assert Counter(panel.plan(e, s) for e in base.PORTS for s in base.MODELS) == {
        ("count", "flags", "flags", "count"): 2,
        ("flags", "count", "count", "flags"): 2,
    }


def test_reduce_answers_only_and_reject_non_bits():
    for mask in product("01", repeat=4):
        hits = [k for k, b in zip(panel.KEYS, mask, strict=True) if b == "1"]
        assert panel.decision("flags", "".join(mask)) == (hits[0] if len(hits) == 1 else "R0")
    for rule in panel.RULES:
        assert panel.decision(rule, None) is None
        for invalid in ("1", "R5", "false", "00000", "0012", [], True, " 0010"):
            with pytest.raises(ValueError):
                panel.decision(rule, invalid)
    with pytest.raises(ValueError):
        panel.decision("other", None)


def schema(engine, body):
    return (
        body["format"] if engine == "ollama" else body["response_format"]["json_schema"]["schema"]
    )


@pytest.mark.parametrize("engine", base.PORTS)
def test_schema_is_answer_independent_and_input_is_the_same(engine):
    fixed = {}
    for i, case in enumerate(panel.CASES):
        for rule in panel.RULES:
            body = panel.request(engine, "06", i, rule)
            claim = schema(engine, body)
            assert claim == fixed.setdefault(rule, claim)
            assert claim["additionalProperties"] is False
            fields = claim["properties"]
            assert claim["required"] == list(fields)
            text = body["messages"][0]["content"]
            assert len(body["messages"]) == 1 and "虚构公司 TEST" in text
            assert not any(str(f.value) in text for f in panel.protocol._FILINGS)
            assert not any(word in text for word in ("unique", "repeated", "missing", "aliases"))
            names = json.loads(text.splitlines()[-1])
            assert tuple(names.values()) == case.labels and tuple(names) == panel.KEYS
            if rule == "flags":
                assert set(fields) == {"source", "unit", *panel.KEYS}
                assert all(fields[k] == {"type": "boolean"} for k in panel.KEYS)
            else:
                original = base.request(engine, "06", i, "count")
                assert fields["row"]["enum"] == list(base.CHOICES)
                assert (
                    text.splitlines()[2:-1] == original["messages"][0]["content"].splitlines()[2:-1]
                )
    assert len(fixed) == 2


@pytest.mark.parametrize("engine", base.PORTS)
def test_allow_only_four_literal_booleans_and_proper_envelope(engine):
    fields = dict(source=panel.CASES[0].source, unit="分", R1=True, R2=False, R3=True, R4=False)

    def take(i, item, rule="flags", seen=None, **patch):
        raw = response(engine, i, json.dumps(item), **patch)
        return panel.receive(engine, "06", 0, raw, set() if seen is None else seen, rule)[0]

    seen = set()
    assert take(1, fields, seen=seen) == "1010"
    with pytest.raises(ProbeError):
        take(1, fields, seen=seen)
    for patch in (
        dict(unit="元"),
        dict(source="Z"),
        dict(R2=1),
        dict(R3="true"),
        dict(R1=[]),
        dict(R4=None),
        dict(row="R0"),
    ):
        assert take(2, {**fields, **patch}) is None
    assert take(3, {k: v for k, v in fields.items() if k != "R2"}) is None
    assert take(4, fields, "count") is None
    direct = dict(source=fields["source"], unit="分", row="R0")
    assert take(5, direct) is None
    assert take(6, direct, "count") == "R0"
    assert take(7, {**direct, "row": "R9"}, "count") is None
    assert take(8, "untrusted") is None
    for patch in (
        dict(remote_host="x"),
        dict(model="elsewhere"),
        dict(truncated=True),
        dict(tool_calls=[1]),
    ):
        with pytest.raises(ProbeError):
            take(9, fields, **patch)


@pytest.mark.parametrize("engine", base.PORTS)
def test_only_explicit_test_and_result_whitelist(monkeypatch, engine):
    calls = []

    def reply(port, deadline, path, body):
        assert port == base.PORTS[engine] and path == base.probe._PATHS[engine]
        i = len(calls) % 96
        case = panel.CASES[i]
        rule = panel.plan(engine, "06")[len(calls) // 96]
        calls.append(rule)
        flags = {k: b == "1" for k, b in zip(panel.KEYS, panel.expected(case), strict=True)}
        obj = dict(
            source=case.source, unit="分", **(flags if rule == "flags" else {"row": case.target})
        )
        return response(engine, len(calls), json.dumps(obj))

    monkeypatch.setattr(base.probe, "_exchange", reply)
    monkeypatch.setattr(base.probe, "_identify", lambda *a: "fixed")
    with pytest.raises(ProbeError):
        panel.run(engine=engine, size="06")
    with pytest.raises(ProbeError):
        panel.run(engine=engine, size="cloud", enabled=True)
    assert not calls
    data = panel.run(engine=engine, size="06", enabled=True)
    assert len(calls) == len(data["records"]) == 384
    assert not any(term in json.dumps(data) for term in ("messages", "content", "mock-"))
    for rule, r in zip(calls, data["records"], strict=True):
        assert panel.decision(rule, r["reply"]) == panel.CASES[r["case"] - 1].target
