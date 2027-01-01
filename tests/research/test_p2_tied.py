"""Protocol transcripts only. No external credentials, endpoint or provider."""

import json
import re
from itertools import product

import pytest

from services.quant.p2_tied import freeze
from services.research.p2_benchmark import PROVIDERS
from services.research.p2_tied import INSTRUCTION, Slot, body, inspect, question
from services.research.pilot_protocol import MODELS
from tests.performance.p2_benchmark import answer_stream
from tests.performance.p2_tied import answer, attempt


@pytest.mark.parametrize("p", PROVIDERS)
def test_request_is_a_closed_projection_not_a_local_ranking(p):
    for stop, trial in product(range(3), range(32)):
        slot = Slot(stop, trial, p)
        raw = body(slot)
        assert b"TEST" not in raw and b"identity" not in raw
        wire = json.loads(raw)
        assert wire.pop("model") == MODELS[p] and wire.pop("stream") is True
        messages = wire.pop("input" if p == "openai" else "messages")
        if p == "openai":
            assert wire == dict(max_output_tokens=128, store=False)
        else:
            assert wire.pop("stream_options") == {"include_usage": True}
            assert wire.pop("max_tokens") == 128
            assert wire == (
                {"thinking": {"type": "disabled"}}
                if p == "deepseek"
                else {"enable_thinking": False}
            )
        assert len(messages) == 1 and messages[0].keys() == {"role", "content"}
        assert messages[0]["role"] == "user"
        task = json.loads(messages[0]["content"])
        assert task == question(slot)
        assert task.pop("instruction") == INSTRUCTION and task.pop("task") == slot.stamp
        assert task.keys() == {"rows"} and len(task["rows"]) == 40
        labels = [x["label"] for x in task["rows"]]
        assert labels == sorted(set(labels))
        assert all(re.fullmatch("N[1-8][0-9]{4}", x) for x in labels)
        assert all(set(x) == {"label", "score"} and type(x["score"]) is int for x in task["rows"])
        # No local rank tag is sent.
        assert sorted(x["score"] for x in task["rows"]) == sorted(
            r.score for r in freeze(stop, trial).local.selected if r.score is not None
        )


def test_labels_are_disjoint_across_cases_and_projection_changes_cannot_reach_the_pool():
    batches = [Slot(stop, r, p) for p, stop, r in product(PROVIDERS, range(3), range(32))]
    assert len({x.label for slot in batches for x in slot.rows()}) == 288 * 40
    slot = batches[0]
    expected = body(slot)
    copy = question(slot)
    copy["rows"][0].update(score=0, identity="poison")
    assert body(slot) == expected


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("stop", [0, 1, 2])
def test_metering_and_deadline_independent_of_the_answer(p, stop):
    slot = Slot(stop, 0, p)
    expected = freeze(stop, 0).names
    for fault, status in (
        ("order", "same"),
        ("clean", "same"),
        ("model", "wire"),
        ("cut", "wire"),
        ("usage", "wire"),
        ("batch", "task"),
        ("none", "missing"),
        ("late", "same"),
        ("duplicate", "labels"),
        ("outside", "labels"),
        ("wrong", "different"),
    ):
        found = attempt(slot, fault)
        assert found.result == status
        assert (found.tokens is None) == (status in {"wire", "missing"})
        assert found.accepted == (fault in {"clean", "order"})
        assert found.timely == (fault not in {"late", "none"})
        assert freeze(stop, 0).names == expected


@pytest.mark.parametrize("p", PROVIDERS)
def test_strict_set_and_schema_not_only_totals(p):
    slot = Slot(2, 2, p)
    good = answer(slot)
    assert len(good["above"]) == 2
    other = next(r.label for r in slot.rows() if r.score == 100)
    for changed, result in (
        (dict(above=good["above"][:1]), "different"),
        (dict(above=[other, good["above"][0]]), "different"),
        (dict(above=[{}]), "labels"),
        (dict(above=None), "shape"),
        (dict(above=[other] * 41), "shape"),
        (dict(task=None), "task"),
        (dict(sum=4003.0), "shape"),
        (dict(sum=True), "shape"),
        (dict(trade=True), "shape"),
        (dict(sum=10**12), "shape"),
    ):
        data = json.dumps(good | changed)
        report = inspect(slot, 20, [answer_stream(p, data)])
        assert report.result == result and report.tokens and not report.accepted
        assert "trade" not in repr(report)
    data = json.dumps(good)
    for invalid in ("[]", "bad", data[:-1] + ',"sum":4003}', data[:-1] + ',"other":NaN}'):
        assert inspect(slot, 1, [answer_stream(p, invalid)]).result == "shape"
    wire = answer_stream(p, data)
    assert inspect(slot, 59, (wire[i : i + 1] for i in range(len(wire)))).accepted
    assert not inspect(slot, 60, [wire]).accepted
    for other_p in PROVIDERS:
        if p != other_p:
            assert not inspect(Slot(2, 2, other_p), 20, [wire]).accepted


@pytest.mark.parametrize("bad", [True, 1.0, -1, 3601, None, "1"])
def test_absent_is_distinct_from_untrusted_timing(bad):
    with pytest.raises(ValueError):
        inspect(Slot(0, 0, "qwen"), bad, [])
    with pytest.raises(ValueError):
        inspect(Slot(0, 0, "openai"), 5, None)


@pytest.mark.parametrize(
    "slot", [(3, 0, "qwen"), (0, 32, "qwen"), (True, 0, "qwen"), (1, 1, "local")]
)
def test_no_other_slots(slot):
    with pytest.raises(ValueError):
        Slot(*slot)
