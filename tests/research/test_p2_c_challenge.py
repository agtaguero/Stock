"""Non-GPT control. Two independent answers before any exchange of views."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier

import pytest

from services.quant.pilot_study import WINDOWS
from services.research.p2_c_challenge import Challenge, Check
from services.research.pilot_cloud import Blocked
from services.research.pilot_protocol import MODELS
from services.research.pilot_teams import Seat
from services.research.policy import Quota
from tests.performance.c_challenge import (
    GRANTS,
    MANAGER,
    OUT,
    finished,
    meter,
    open_question,
    post,
    proposal,
    render,
    request,
    response,
)
from tests.performance.p2_benchmark import answer_stream
from tests.performance.p2_routing import alter


def test_schedules():
    report = render()
    assert report == OUT.read_text(encoding="utf-8")
    assert json.loads(report)["totals"] == {"all": 256, "missing": 175, "signed": 16, "late": 65}


def test_ceil_and_equality():
    for total in range(100, 131):
        for v in range(59, 83):
            row = Check("S01", total, v)
            assert 5 * (row.minimum - 1) < 3 * total <= 5 * row.minimum
            assert bool(row.gap) == (5 * v < 3 * total)
            assert (v + row.gap) * 5 >= 3 * total


def initial(run):
    a, b = [open_question(run, n, 101) for n in (1, 2)]
    for q in (a, b):
        finished(run, q, 102)
    return a, b


def ready(run):
    initial(run)
    q = open_question(run, 3, 103)
    finished(run, q, 104)
    return q


def test_only_reveals_verified_claim_after_distinct_blind_steps(tmp_path):
    with Challenge(tmp_path, MANAGER) as run:
        assert not run.handoff(1, GRANTS, 100)
        reviewer = open_question(run, 2, 101)
        finished(run, reviewer, 102)
        assert not run.handoff(3, GRANTS, 103)
        analyst = open_question(run, 1, 104)
        assert not post(run, analyst, True, 105)
        assert not run.handoff(3, GRANTS, 106)
        assert post(run, analyst, False, 107)
        assert not run.handoff(3, GRANTS, 107)
        follow = open_question(run, 3, 108)
        for q, provider in ((analyst, "deepseek"), (reviewer, "qwen"), (follow, "qwen")):
            req = json.loads(q.body)
            assert req["model"] == MODELS[provider]
            assert req["stream"] and len(req["messages"]) == 1
            assert req["messages"][0]["role"] == "user"
            payload = request(q)
            assert payload["rows"] == [
                dict(sample=w.key, preceding=list(w.signal.preceding), volume=w.signal.volume)
                for w in WINDOWS
            ]
            assert (
                q.ticket.copy.encode() not in q.body and q.ticket.operation.encode() not in q.body
            )
            assert set(payload) == (
                {"task", "instruction", "rows"} | ({"missed"} if q == follow else set())
            )
        assert request(follow)["missed"] == proposal(analyst)["missed"]
        assert "missed" not in request(reviewer)["instruction"]
        finished(run, follow, 109)
        assert not run.sign(MANAGER, GRANTS, 109)
        assert not run.sign(replace(MANAGER), GRANTS, 110)
        assert not run.sign(Seat("B", "B-1", "openai"), GRANTS, 110)
        assert run.sign(MANAGER, GRANTS, 110)
        assert not run.sign(MANAGER, GRANTS, 111)
        with pytest.raises(Blocked):
            run.publish(GRANTS, 159)
        s = run.publish(GRANTS, 160)
        assert s.signed_at == 110 and s.usable
        assert (s.calls.available, s.calls.settled, s.calls.owner) == (12, 3, "C")
        assert [x.gap for x in s.facts] == [8900, 12000, 6300, 15000, 10000, 17900]
        assert s.sealed == (107, 102, 109)


@pytest.mark.parametrize("n", [1, 2, 3])
@pytest.mark.parametrize("bad", ["model", "usage", "cut", "task", "number", "shape", "duplicate"])
def test_invalid_response_cannot_be_repaired_by_replay(tmp_path, n, bad):
    with Challenge(tmp_path, MANAGER) as run:
        if n == 3:
            initial(run)
        q = open_question(run, n, 103)
        assert run.receive(q.ticket, [response(q, bad)], 104) in ("incomplete", "invalid")
        assert run.meter(meter(q), 104) == "recorded"
        run.receive(q.ticket, [response(q)], 105)
        assert not run.seal(q.ticket, GRANTS, 106)
        assert not run.handoff(n, GRANTS, 107)
        assert not run.sign(MANAGER, GRANTS, 120)
        s = run.publish(GRANTS, 160)
        assert not s.usable and not s.facts
        assert s.calls.settled == (3 if n == 3 else 1)


@pytest.mark.parametrize("value", [True, 0, 30000.0, "30000", None, [30000]])
def test_non_integer_or_incorrect_threshold(tmp_path, value):
    with Challenge(tmp_path, MANAGER) as run:
        q = open_question(run, 2, 101)
        data = proposal(q)
        data["floors"][0] = value
        wrong = answer_stream("qwen", json.dumps(data))
        assert run.receive(q.ticket, [wrong], 102) == "invalid"


def test_skip_bad_approval_and_no_openai_route(tmp_path):
    with pytest.raises(Blocked):
        Challenge(tmp_path, Seat("A", "A-1", "openai"))
    a, b = GRANTS
    with Challenge(tmp_path, MANAGER) as run:
        assert not run.handoff(1, (b, a), 101)
        assert not run.handoff(1, GRANTS, 102)
        assert not run.handoff(2, (a, replace(b, materials=())), 103)
        assert run.publish(GRANTS, 160).calls.available == 15


@pytest.mark.parametrize("step", ["blind", "seal", "review", "sign", "publish"])
@pytest.mark.parametrize("side", [0, 1])
def test_recheck_both_permissions_and_never_reinstate_use(tmp_path, step, side):
    expired = list(GRANTS)
    item = GRANTS[side]
    expired[side] = replace(item, profile=replace(item.profile, consent=None))
    bad = tuple(expired)
    with Challenge(tmp_path, MANAGER) as run:
        if step == "blind":
            assert not run.handoff(side + 1, bad, 101)
        elif step == "seal":
            q = open_question(run, side + 1, 101)
            assert run.meter(meter(q), 102) == "recorded"
            assert run.receive(q.ticket, [response(q)], 102) == "recorded"
            assert not run.seal(q.ticket, bad, 103)
            assert not run.seal(q.ticket, GRANTS, 104)
        elif step == "review":
            initial(run)
            assert not run.handoff(3, bad, 103)
            assert not run.handoff(3, GRANTS, 104)
        elif step == "sign":
            ready(run)
            assert not run.sign(MANAGER, bad, 105)
            assert not run.sign(MANAGER, GRANTS, 106)
        else:
            ready(run)
            assert run.sign(MANAGER, GRANTS, 105)
            assert not run.publish(bad, 160).usable
        s = run.publish(GRANTS, 161)
        assert s.signed_at == (105 if step == "publish" else None)
        assert not s.usable and not s.facts


@pytest.mark.parametrize("kind", ["meter", "answer", "revoked", "restored"])
def test_late_conflict_keeps_signed_time_and_counts_but_no_release(tmp_path, kind):
    with Challenge(tmp_path, MANAGER) as run:
        q = ready(run)
        assert run.sign(MANAGER, GRANTS, 105)
        if kind == "meter":
            assert run.meter(meter(q, 2), 106) == "conflict"
        elif kind == "answer":
            assert run.receive(q.ticket, [response(q, "number")], 106) == "conflict"
        elif kind == "revoked":
            run.stop(106)
        if kind == "restored":
            folder = tmp_path / "restored"
            folder.mkdir()
            run.restore(folder)
            with Challenge(folder, MANAGER) as copy:
                with pytest.raises(Blocked):
                    copy.meter(meter(q), 107)
                s = copy.publish(GRANTS, 160)
                assert s.calls.disabled
            assert run.publish(GRANTS, 160).usable
        else:
            s = run.publish(GRANTS, 160)
        assert s.signed_at == 105 and not s.usable and not s.facts and s.calls.settled == 3


def test_unresolved_visible_across_takeover(tmp_path):
    with Challenge(tmp_path, MANAGER) as old:
        a, b = initial(old)
        q = open_question(old, 3, 103)
        assert old.receive(q.ticket, [response(q)], 104) == "recorded"
        with Challenge(tmp_path, MANAGER) as fresh:
            fresh.recover(105)
            with pytest.raises(Blocked):
                old.meter(meter(q), 106)
            assert not fresh.handoff(3, GRANTS, 106)
            assert not fresh.sign(MANAGER, GRANTS, 159)
            s = fresh.publish(GRANTS, 160)
            assert (s.calls.unknown, s.calls.available, s.calls.settled) == (1, 12, 2)
            assert fresh.meter(meter(q), 161) == "recorded"
            assert not fresh.seal(q.ticket, GRANTS, 161)
            assert not fresh.sign(MANAGER, GRANTS, 161)
            s = fresh.publish(GRANTS, 161)
            assert s.calls.settled == 3 and not s.usable and s.sealed == (102, 102, None)


def test_held_spending_and_overrun(tmp_path):
    a, b = GRANTS
    small = (a, replace(b, profile=alter(b.profile, short=Quota(2, 0, 0))))
    with Challenge(tmp_path, MANAGER) as run:
        initial(run)
        assert not run.handoff(3, small, 103)
        assert not run.handoff(3, GRANTS, 104)
        s = run.publish(GRANTS, 160)
        assert not s.usable and s.calls.available == 13
    (tmp_path / "other").mkdir()
    with Challenge(tmp_path / "other", MANAGER) as run:
        q = open_question(run, 2, 101)
        assert run.meter(meter(q, 3), 102) == "recorded"
        run.receive(q.ticket, [response(q)], 102)
        assert not run.seal(q.ticket, GRANTS, 103)
        assert run.publish(GRANTS, 160).calls.settled == 1


def test_independent_stream_aliases_and_duplicate_billing(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    with Challenge(tmp_path / "a", MANAGER) as a, Challenge(tmp_path / "b", MANAGER) as b:
        x, y = open_question(a, 2, 101), open_question(b, 2, 101)
        assert request(x)["task"] != request(y)["task"]
        with pytest.raises(Blocked):
            b.receive(x.ticket, [response(x)], 102)
        with pytest.raises(Blocked):
            a.meter(meter(y), 102)
        assert b.receive(y.ticket, [response(x)], 103) == "invalid"
        assert not b.seal(y.ticket, GRANTS, 104)
        finished(a, x, 102)
        finished(a, open_question(a, 1, 103), 104)
        z = open_question(a, 3, 105)
        assert a.meter(replace(meter(z), reference=meter(x).reference), 106) == "conflict"
        assert not a.sign(MANAGER, GRANTS, 107)


def test_two_reviewers_only_one_handoff_and_signature(tmp_path):
    with Challenge(tmp_path, MANAGER) as run:
        initial(run)
    ready_to_act = Barrier(2)

    def act(sign):
        with Challenge(tmp_path, MANAGER) as other:
            ready_to_act.wait(timeout=10)
            return other.sign(MANAGER, GRANTS, 105) if sign else other.handoff(3, GRANTS, 103)

    with ThreadPoolExecutor(max_workers=2) as pool:
        winners = [q for q in pool.map(act, (False, False)) if q]
        assert len(winners) == 1
        with Challenge(tmp_path, MANAGER) as run:
            finished(run, winners[0], 104)
        assert sorted(pool.map(act, (True, True))) == [False, True]
    with Challenge(tmp_path, MANAGER) as run:
        assert run.publish(GRANTS, 160).usable
