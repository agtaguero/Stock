"""Regression and independent controls for the synthetic D20 exercise."""

import json
from dataclasses import replace
from datetime import timedelta

import pytest

from services.research.model_protocol import MAX_BYTES
from services.research.p2_benchmark import PROVIDERS, Delivery, Receipt, Task, decode
from services.research.p2_benchmark_score import STOPS, compare, snapshot
from services.research.p2_pairing import Exposure, fixture, interventions, opening, score
from tests.performance.p2_benchmark import (
    ORACLE,
    TAPE,
    archive,
    payload,
    render,
    results,
    stream,
    tape,
)


@pytest.fixture(scope="module")
def events():
    return archive()


@pytest.mark.parametrize("provider", PROVIDERS)
def test_arbitrary_fragmentation_and_no_other_task_data(provider):
    t = Task(provider, 5)
    request = t.assignment()
    assert request["incomeFen"] == request["expenseFen"] == 650
    assert set(request) == {
        "question",
        "task",
        "model",
        "role",
        "channel",
        "incomeFen",
        "expenseFen",
        "instruction",
    }
    assert "answer" not in str(request)
    data = stream(t, payload(t, 0))
    expected = Receipt("ok", 270, 0)
    assert decode(t, [data]) == decode(t, (bytes([b]) for b in data)) == expected
    for n in (1, 9, 17, len(data) // 2, len(data) - 2, len(data)):
        assert decode(t, [data[:n], data[n:]]) == expected
    assert decode(t, [data, data]).answer is None
    assert decode(t, [data[:-1]]).answer is None


@pytest.mark.parametrize("provider", PROVIDERS)
@pytest.mark.parametrize("fault", ["cut", "model", "usage"])
def test_fail_closed(provider, fault):
    t = Task(provider, 1)
    v = decode(t, [stream(t, payload(t, 100), fault)])
    assert v.tokens is None and v.answer is None and v.state != "ok"
    assert "netFen" not in repr(v)


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("q", PROVIDERS)
def test_slot_binding(p, q):
    t = Task(p, 2)
    body = payload(t, 165)
    raw = stream(t, body)
    if p != q:
        assert decode(Task(q, 2), [raw]).answer is None
    assert decode(Task(p, 3), [raw]) == Receipt("identity", 270)
    assert decode(t, [stream(t, payload(Task(q, 4), 165))]) == Receipt("identity", 270)


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize(
    "value", [True, False, "165", 165.0, 2**60, None, -1000000001, {"price": 165}, [165]]
)
def test_no_coercion(p, value):
    t = Task(p, 1)
    assert decode(t, [stream(t, payload(t, value))]) == Receipt("answer", 270)


def test_strict_json_and_roles():
    t = Task("openai", 2)
    audit = Task("openai", 2, "reviewer")
    msg = payload(t, 165)
    for text in (
        msg[:-1] + ',"netFen":156}',
        msg[:-1] + ',"comment":"private"}',
        msg + "[]",
        "Hello, everyone",
    ):
        assert decode(t, [stream(t, text)]) == Receipt("answer", 270)
    assert decode(t, [stream(t, payload(audit, 156))]) == Receipt("identity", 270)
    one = Task("qwen", 1)
    for field, value in (
        ("question", True),
        ("model", "qwen"),
        ("task", "D20/qwen/lead/02"),
        ("channel", "openai"),
        ("role", False),
    ):
        value_map = {**one.identity(), field: value, "netFen": 100}
        assert decode(one, [stream(one, json.dumps(value_map))]) == Receipt("identity", 270)


@pytest.mark.parametrize("bad", [True, 0, 21, 1.0, "2"])
def test_registered_numbers(bad):
    with pytest.raises(ValueError):
        Task("deepseek", bad)


def test_bounded_delivery():
    for args in [
        ("openai", 3, "reviewer"),
        ("qwen", 2, "reviewer"),
        ("unknown", 2),
        ("qwen", 5, "other"),
    ]:
        with pytest.raises(ValueError):
            Task(*args)
    t = Task("openai", 2)
    for seconds in (-1, True, 0.1, 3601):
        with pytest.raises(ValueError):
            Delivery(t, seconds, b"")
    with pytest.raises(ValueError):
        Delivery(t, 20, b"x" * (MAX_BYTES + 1))
    with pytest.raises(ValueError):
        snapshot(tuple([Delivery(t, 0, b"")] * 257), 0, "baseline")
    for stop in (5.0, False, 2, 25):
        with pytest.raises(ValueError):
            snapshot((), stop, "baseline")
    with pytest.raises(ValueError):
        snapshot((), 0, "unknown")
    with pytest.raises(ValueError):
        snapshot((), 5, "second", interventions())
    with pytest.raises(ValueError):
        compare({}, "openai", "openai")


@pytest.mark.parametrize("minute", STOPS)
def test_time_barrier(events, minute):
    actual = snapshot(events, minute, "baseline")
    assert len(actual) == minute * 3
    assert actual == snapshot(tuple(reversed(events)), minute, "baseline")
    assert actual == snapshot(
        tuple(e for e in events if e.arrived <= minute * 60), minute, "baseline"
    )
    assert all(t.number <= minute and t.role == "lead" for t in actual)
    assert all(
        c.seconds is None or (t.number - 1) * 60 + c.seconds <= minute * 60
        for t, c in actual.items()
    )


def test_dont_see_subsequent_arrival_for_a_completed_question(events):
    t = Task("qwen", 10)
    before = snapshot(events, 10, "baseline")
    assert before[t].state == "timely" and before[t].answer == 105
    after = snapshot(events, 15, "baseline")
    assert after[t].state == "conflict" and after[t].observed == (270, 270)
    assert after[t].answer is None and after[t].tokens is None
    assert after[Task("qwen", 12)].copies == 1
    assert after[Task("qwen", 12)].tokens == 270
    assert after[Task("qwen", 15)].state == "absent"
    assert before == snapshot(events, 10, "baseline")
    # Even an already queued next task at the exact cutoff is not due.
    surprise = Delivery(Task("qwen", 11), 0, b"")
    assert before == snapshot((*events, surprise), 10, "baseline")


def test_first_seen_exact_deadline_and_conflicting_failure(events):
    target = Task("qwen", 16)
    item = next(r for r in events if r.task == target)
    for second in (0, 59, 60, 61):
        replay = replace(item, seconds=second)
        result = snapshot((replay, item), 20, "baseline")[target]
        assert result.seconds == min(second, 60)
        assert result.state == ("timely" if second < 60 else "late")
        assert result.copies == 1
    other = replace(item, transcript=b"")
    assert snapshot((other, item), 20, "baseline")[target].state == "conflict"


@pytest.mark.parametrize(
    ("start", "end", "affected"), [(-1, 0, False), (-1, 1, True), (20, 21, True), (21, 60, False)]
)
def test_interval_boundaries(events, start, end, affected):
    t = Task("openai", 2)
    begin = opening(t.number)
    e = Exposure(
        "openai", "budget", begin + timedelta(seconds=start), begin + timedelta(seconds=end)
    )
    cells = snapshot(events, 5, "exposed", (e,))
    assert bool(cells[t].cause) is affected
    assert not cells[Task("deepseek", 2)].cause


def test_all_cost_buckets_and_exclusions(events):
    baseline = snapshot(events, 20, "baseline")
    a = compare(baseline, "openai", "deepseek")
    b = compare(snapshot(events, 20, "exposed", interventions()), "openai", "deepseek")
    ref = score(fixture())
    assert a["common"] == len(ref.common) == 17 and a["outcomes"] == [14, 2, 1, 0]
    assert [a[k]["timely"] for k in ("left", "right")] == [ref.ontime_a, ref.ontime_b] == [18, 19]
    assert (
        [a[k]["correct"] for k in ("left", "right")] == [ref.correct_a, ref.correct_b] == [16, 15]
    )
    assert a["tail"] == [8, 8] and not a["review"]
    assert (
        b["common"] == 14
        and b["excluded"] == 3
        and b["outcomes"] == [14, 0, 0, 0]
        and b["tail"] is None
    )
    for pair in (a, b):
        assert pair["left"]["fees"] + pair["right"]["fees"] == ref.simulated_fee_fen == 98
        assert pair["left"]["wrong"] + pair["right"]["wrong"] == ref.errors == 3
    audit = compare(snapshot(events, 20, "second"), "openai", "deepseek")
    assert audit["left"]["fees"] == 40 and audit["left"]["tokens"] == 5400
    assert dict(audit, left=dict(audit["left"], fees=38, tokens=5130)) == a
    none = compare(snapshot(events, 20, "disjoint"), "openai", "deepseek")
    assert none["common"] == 0 and none["tail"] is None
    assert none["left"]["timely"] == 10 and none["right"]["timely"] == 9
    c = compare(baseline, "qwen", "openai")["left"]
    assert c == dict(
        timely=13,
        invalid=5,
        absent=1,
        late=1,
        affected=0,
        usable=10,
        correct=9,
        copies=1,
        unknown=5,
        tokens=4050,
        fees=60,
        wrong=3,
    )
    assert [baseline[Task("qwen", n)].state for n in [3, 4, 6, 8, 10, 12, 15, 16]] == [
        "cut",
        "identity",
        "envelope",
        "usage",
        "conflict",
        "timely",
        "absent",
        "late",
    ]


@pytest.mark.parametrize("different", [0, 7, 8, 17, 20])
def test_two_sided_tail_and_predeclared_minimum(events, different):
    data = snapshot(events, 20, "baseline")
    for i in range(1, 21):
        for p in ("openai", "deepseek"):
            t = Task(p, i)
            income, cost = (t.assignment()[k] for k in ("incomeFen", "expenseFen"))
            answer = income - cost + int(p == "deepseek" and i <= different)
            data[t] = replace(data[t], state="timely", answer=answer)
    r = compare(data, "openai", "deepseek")
    assert r["review"] == (different >= 8)
    assert r["tail"] == ([2, 2**different] if different else None)
    r2 = compare(data, "deepseek", "openai")
    assert r["tail"] == r2["tail"]
    assert r["outcomes"] == [20 - different, different, 0, 0]


def test_tape_and_oracle(events):
    assert len(events) == 61
    assert render(tape(events)) == TAPE.read_text(encoding="utf-8")
    data = results(events)
    assert len(data) == 50
    assert render(data) == ORACLE.read_text(encoding="utf-8")
    assert "verdict-1" not in render(tape(events))
    assert "netFen" not in render(tape(events))
