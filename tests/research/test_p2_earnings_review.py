"""Offline A review. In particular a new answer never replaces an old observation."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier

import pytest

from services.research.p2_earnings import Quarter, as_of, frozen
from services.research.p2_earnings_review import ROLES, EarningsReview
from services.research.pilot_cloud import Blocked
from services.research.pilot_teams import Seat
from tests.performance.earnings_review import (
    GRANTS,
    MANAGER,
    OUT,
    answer,
    begin,
    opening,
    original_catalogue,
    proposal,
    reading,
    render,
    request,
    settle,
)
from tests.performance.p2_routing import alter


def test_full_comparison():
    raw = render()
    assert raw == OUT.read_text(encoding="utf-8")
    expected = json.loads(raw)
    assert expected["totals"] == {"signed": 16, "late": 65, "missing": 175}
    assert expected["signatures"] == {"141": 1, "159": 15}


def test_local_only_records_never_supply_exercise_inputs():
    assert original_catalogue() == (22_150_000_000, 18_500_000_000)
    for v in (1, 2):
        item = frozen(v)
        assert all(
            r.instrument_id == "FUND-X" and r.source == "synthetic/earnings-1" for r in item.rows
        )
        assert not set(item.totals()) & set(original_catalogue())
    assert frozen(1).refs[5:7] == ("6.1", "7.1")
    assert frozen(2).refs[5:7] == ("6.2", "7.2")


def test_pre_registered_boundaries():
    assert as_of(99).status == "unseen"
    for i in range(100, 120):
        assert as_of(i).snapshot == frozen(1)
    for i in range(120, 128):
        assert as_of(i).status == "partial" and as_of(i).snapshot is None
    for i in range(128, 180):
        assert as_of(i).snapshot == frozen(2)
    for i in (180, 181, 10000):
        assert as_of(i).status == "withdrawn" and not as_of(i).snapshot
    for bad in (False, 0.5, -1, 365 * 86400 + 1):
        with pytest.raises(ValueError):
            as_of(bad)
    assert frozen(1).quarter() == Quarter(300_000_000, 40_000_000, 34_000_000, 37_000_000)
    assert frozen(2).quarter() == Quarter(300_000_000, 26_000_000, 17_000_000, 37_000_000)
    assert frozen(1).quarter().verdict == "keep" and frozen(2).quarter().verdict == "reject"


@pytest.mark.parametrize(
    "values,verdict",
    [
        ((100, 10, 8, 10), "keep"),
        ((100, 10, 8, 9), "reject"),
        ((100, 10, 7, 10), "reject"),
        ((100, 10, 11, 10), "keep"),
        ((100, 0, 0, 10), "undefined"),
        ((0, 10, 9, 0), "undefined"),
        ((-1, 10, 10, 10), "undefined"),
        ((10, -5, 9, 10), "undefined"),
        ((20, 18, 1, -30), "reject"),
    ],
)
def test_no_division_or_rounding_can_change_threshold(values, verdict):
    assert Quarter(*values).verdict == verdict


def test_anchors_per_task_and_no_other_team_opinions(tmp_path):
    with EarningsReview(tmp_path, MANAGER) as run:
        assert not run.handoff(1, GRANTS, 99)
        assert not run.handoff(4, GRANTS, 100)
        assert run.open_experiment(100)
        assert not run.open_experiment(101)
        for n in range(1, 7):
            t = 102 + n * 2 if n <= 3 else 128 + n * 2
            if n == 4:
                assert run.open_experiment(128)
            q = begin(run, n, t)
            assert not run.handoff(n, GRANTS, t)
            assert q.ticket.scope.provider == ROLES[(n - 1) % 3][0]
            obj = json.loads(q.body)
            prompt = request(q)
            assert not ({"tools", "metadata", "Authorization", "user", "background"} & obj.keys())
            assert obj["stream"] is True and not obj.get("store")
            assert set(prompt) == {
                "task",
                "company",
                "source",
                "fields",
                "unit",
                "periods",
                "values",
                "refs",
                "edition",
                "instruction",
            }
            assert prompt["unit"] == "fen" and prompt["company"] == "FUND-X"
            assert prompt["periods"] == ["2026-06-30", "2026-09-30"]
            assert prompt["values"] == list(frozen(1 if n <= 3 else 2).totals())
            assert not any(
                k in q.body.decode()
                for k in ("DEMO05", q.ticket.copy, q.ticket.operation, "签署", "总监", "候选")
            )
            payload = answer(q)
            assert (
                run.receive(q.ticket, (payload[i : i + 1] for i in range(len(payload))), t + 1)
                == "recorded"
            )
            assert not run.seal(q.ticket, GRANTS, t + 1)
            assert run.meter(reading(q), t + 1) == "recorded"
            assert run.seal(q.ticket, GRANTS, t + 1)
            assert run.meter(reading(q), t + 1) == "duplicate"
            assert run.receive(q.ticket, [payload], t + 1) == "duplicate"
        assert run.sign(MANAGER, 2, GRANTS, 150)
        result = run.assess(GRANTS, 160)
        assert result.adopted == "reject" and result.reproduced
        assert result.experiments == ((1, 100), (2, 128))
        assert [(a.owner, a.settled) for a in result.accounts] == [("A", 4), ("D", 2)]


def test_old_reply_after_partial_or_complete_revision_is_billable_only(tmp_path):
    with EarningsReview(tmp_path, MANAGER) as run:
        early = begin(run, 1, 101)
        later = begin(run, 2, 101)
        assert not run.handoff(3, GRANTS, 101)  # two institution slots
        assert not run.handoff(4, GRANTS, 119)
        assert run.meter(reading(early), 119) == "recorded"
        assert run.receive(early.ticket, [answer(early)], 120) == "recorded"
        assert not run.seal(early.ticket, GRANTS, 120)
        assert not run.sign(MANAGER, 1, GRANTS, 127)
        assert run.receive(later.ticket, [answer(later)], 129) == "recorded"
        assert run.meter(reading(later), 130) == "recorded"
        assert not run.seal(later.ticket, GRANTS, 130)
        assert not run.sign(MANAGER, 1, GRANTS, 132)
        assert not run.handoff(3, GRANTS, 133)
        assert run.open_experiment(134)
        two = begin(run, 4, 134)
        assert run.receive(two.ticket, [answer(early)], 135) == "invalid"
        assert run.meter(reading(two), 135) == "recorded"
        assert run.receive(two.ticket, [answer(two)], 136) == "conflict"
        assert not run.seal(two.ticket, GRANTS, 137)
        s = run.assess(GRANTS, 160)
        assert s.accounts[0].settled == 3 and not s.adopted
        assert s.experiments == ((2, 134),)  # no retroactive registration


def ready(run):
    first = begin(run, 4, 128)
    second = begin(run, 5, 128)
    settle(run, first, 150)
    settle(run, second, 155)
    return first, second


def test_independent_d_is_not_the_manager_or_a_required_signature(tmp_path):
    with pytest.raises(Blocked):
        EarningsReview(tmp_path, Seat("D", "D-1", "openai"))
    with EarningsReview(tmp_path, MANAGER) as run:
        ready(run)
        assert not run.sign(MANAGER, 2, GRANTS, 155)
        assert not run.sign(Seat("A", "A-1", "openai"), 2, GRANTS, 156)
        assert not run.sign(MANAGER, 1, GRANTS, 157)
        assert run.sign(MANAGER, 2, GRANTS, 158)
        assert not run.sign(MANAGER, 2, GRANTS, 159)
        assert not run.assess(GRANTS, 159).adopted
        state = run.assess(GRANTS, 160)
        assert state.adopted == "reject" and not state.reproduced
        assert not run.handoff(6, GRANTS, 160)
        assert not run.sign(MANAGER, 2, GRANTS, 160)
        after = run.assess(GRANTS, 180)
        assert not after.adopted and after.signatures == ((2, 158),)
        assert after.status == "withdrawn" and after.accounts == state.accounts


@pytest.mark.parametrize("n", [4, 5, 6])
@pytest.mark.parametrize(
    "error",
    ["task", "period", "field", "v1", "numeric", "math", "command", "model", "cut", "usage"],
)
def test_never_accept_fabricated_or_incomplete_answers(tmp_path, n, error):
    with EarningsReview(tmp_path, MANAGER) as run:
        q = begin(run, n, 128)
        packet = proposal(q)
        if error == "task":
            packet["task"] = "stale"
        if error == "period":
            packet["refs"].reverse()
        if error == "field":
            packet["refs"][5] = packet["refs"][6]
        if error == "v1":
            packet["edition"] = 1
        if error == "numeric":
            packet["values"][0] = float(packet["values"][0])
        if error == "math":
            packet["values"][1] += 1
        if error == "command":
            packet["action"] = "unauthorized"
        r = run.receive(q.ticket, [answer(q, packet, error)], 129)
        assert r == ("incomplete" if error in ("model", "cut", "usage") else "invalid")
        assert run.meter(reading(q), 130) == "recorded"
        assert not run.seal(q.ticket, GRANTS, 131)
        s = run.assess(GRANTS, 160)
        assert not s.adopted and not s.reproduced
        assert sum(a.settled for a in s.accounts) == 1


@pytest.mark.parametrize("stage", ["send", "seal", "sign", "adopt"])
@pytest.mark.parametrize("field", ["right", "model", "material", "mode"])
def test_rights_rechecked_and_absence_cannot_be_repaired_by_later_permission(
    tmp_path, stage, field
):
    control = GRANTS[0]
    if field == "right":
        control = replace(control, profile=alter(control.profile, entitled=False))
    if field == "material":
        control = replace(control, materials=())
    if field == "mode":
        control = replace(
            control,
            profile=replace(
                control.profile, active=replace(control.profile.active, location="server", host=2)
            ),
        )
    if field == "model":
        control = replace(control, profile=replace(control.profile, checks=()))
    bad = (control, GRANTS[1], GRANTS[2])
    with EarningsReview(tmp_path, MANAGER) as run:
        if stage == "send":
            assert not run.handoff(4, bad, 128)
            assert not run.handoff(4, GRANTS, 130)
        elif stage == "seal":
            q = begin(run, 4, 129)
            run.receive(q.ticket, [answer(q)], 130)
            run.meter(reading(q), 130)
            assert not run.seal(q.ticket, bad, 131)
            assert not run.seal(q.ticket, GRANTS, 132)
        elif stage == "sign":
            ready(run)
            assert not run.sign(MANAGER, 2, bad, 157)
            assert not run.sign(MANAGER, 2, GRANTS, 158)
        else:
            ready(run)
            assert run.sign(MANAGER, 2, GRANTS, 157)
            assert not run.assess(bad, 160).adopted
        assert not run.assess(GRANTS, 161).adopted


@pytest.mark.parametrize("failure", ["late-meter", "late-stream", "partial", "settled"])
def test_recovery_only_counts_bills_when_the_pair_was_incomplete(tmp_path, failure):
    with EarningsReview(tmp_path, MANAGER) as run:
        q = begin(run, 4, 128)
        if failure in ("late-meter", "settled"):
            run.receive(q.ticket, [answer(q)], 134)
        if failure in ("late-stream", "settled"):
            run.meter(reading(q), 134)
    with EarningsReview(tmp_path, MANAGER) as run:
        run.recover(135)
        run.meter(reading(q), 136)
        run.receive(q.ticket, [answer(q)], 136)
        assert run.seal(q.ticket, GRANTS, 137) == (failure == "settled")
        assert run.assess(GRANTS, 160).accounts[0].settled == 1


@pytest.mark.parametrize("kind", ["conflict", "revoked", "restored", "answer"])
def test_conflict_preserves_audit_without_silent_rollback(tmp_path, kind):
    with EarningsReview(tmp_path, MANAGER) as run:
        opening(run)
        q, _ = ready_after_opening(run)
        assert run.sign(MANAGER, 2, GRANTS, 150)
        if kind == "conflict":
            assert run.meter(replace(reading(q), units=2), 155) == "conflict"
        elif kind == "answer":
            assert run.receive(q.ticket, [answer(q, {"different": True})], 155) == "conflict"
        elif kind == "revoked":
            run.stop(155, "openai")
        else:
            folder = tmp_path / "copy"
            folder.mkdir()
            run.restore(folder)
            with EarningsReview(folder, MANAGER) as other:
                assert not other.assess(GRANTS, 160).adopted
                with pytest.raises(Blocked):
                    other.meter(reading(q), 161)
            return
        state = run.assess(GRANTS, 160)
        assert not state.adopted and state.reproduced
        assert state.signatures == ((1, 105), (2, 150))
        assert state.experiments == ((1, 100), (2, 128))
        assert [a.settled for a in state.accounts] == [4, 2]


def ready_after_opening(run):
    a, b = begin(run, 4, 131), begin(run, 5, 131)
    settle(run, b, 135)
    settle(run, a, 140)
    return a, b


def test_two_writers_register_and_sign_at_most_once(tmp_path):
    with EarningsReview(tmp_path, MANAGER) as run:
        ready(run)
    barrier = Barrier(2)

    def act(_):
        with EarningsReview(tmp_path, MANAGER) as other:
            barrier.wait(timeout=20)
            return other.open_experiment(156), other.sign(MANAGER, 2, GRANTS, 156)

    with ThreadPoolExecutor(max_workers=2) as pool:
        rows = list(pool.map(act, range(2)))
    assert [sum(flags) for flags in zip(*rows, strict=True)] == [1, 1]
    with EarningsReview(tmp_path, MANAGER) as run:
        s = run.assess(GRANTS, 160)
        assert s.signatures == ((2, 156),) and s.experiments == ((2, 156),)
