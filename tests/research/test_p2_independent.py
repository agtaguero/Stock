from datetime import UTC, datetime, timedelta
from typing import cast

import pytest
from pydantic import ValidationError

from packages.contracts.intake import TeamViewpoint
from services.market.instruments import SHANGHAI
from services.research.demo_intake import archive
from services.research.independent import Comparison, Critic
from services.research.pilot_teams import Seat

T0 = datetime(2026, 12, 29, 15, 52, tzinfo=SHANGHAI)
VIEW = TeamViewpoint(
    stance="object",
    basis="独立判断",
    counter="已存反证",
    nextReview="等新公告",
    intent="不调整",
    evidence="公告",
    horizon="十日",
    invalidated="缺少兑现依据",
    requestedBp=None,
)
A = Seat("A", "A-1", "openai")
C = Seat("C", "C-1", "qwen")
REVIEW = {A: Critic("A", "deepseek"), C: Critic("C", "qwen")}


def _trial(topic, team, at):
    return Comparison(topic, team, at, critics=tuple(REVIEW[s] for s in team if s in REVIEW))


def test_authority_requires_the_original_seat_and_precommitted_counter():
    trial = _trial("x", (A, C), T0)
    fake = Seat("A", "A-1", "openai")
    with pytest.raises(PermissionError):
        trial.challenge(Critic("A", "deepseek"), "伪造", VIEW.invalidated)
    with pytest.raises(ValueError):
        trial.submit(A, VIEW)
    trial.challenge(REVIEW[A], VIEW.counter, VIEW.invalidated)
    with pytest.raises(PermissionError):
        trial.submit(fake, VIEW)
    with pytest.raises(ValueError):
        trial.submit(C, VIEW)
    for field, value in (
        ("counter", "改写"),
        ("invalidated", "替换反方标准"),
        ("nextReview", "  "),
        ("basis", " "),
        ("intent", " "),
    ):
        with pytest.raises(ValueError):
            trial.submit(A, VIEW.model_copy(update={field: value}))
    trial.submit(A, VIEW)
    with pytest.raises(ValueError):
        trial.submit(A, VIEW)
    with pytest.raises(ValueError):
        trial.challenge(REVIEW[A], "重填", VIEW.invalidated)


@pytest.mark.parametrize("shift", [0, 1, 60])
def test_only_receipt_can_be_added_to_missed_opinion(shift):
    trial = _trial("x", (C, A), T0)
    assert trial.deadline == T0 + timedelta(minutes=28)
    for s in (C, A):
        trial.challenge(REVIEW[s], VIEW.counter, VIEW.invalidated)
    trial.advance(trial.deadline.astimezone(UTC) - timedelta(seconds=1))
    trial.submit(A, VIEW)
    hidden = trial.snapshot()
    assert [p.status for p in hidden.positions] == ["sealed", "absent", "writing", "absent"]
    assert hidden.positions[0].submitted == "16:19:59"
    assert all(p.channel is p.manager is p.view is p.late is None for p in hidden.positions)
    assert not any(
        word in hidden.model_dump_json() for word in ("已存反证", "独立判断", "A-1", "qwen")
    )
    with pytest.raises(PermissionError):
        trial.director("抢先看")
    with pytest.raises(ValueError):
        trial.discuss("抢先讨论")
    trial.advance(trial.deadline)
    opened = trial.snapshot()
    assert opened.positions[0].view == VIEW
    assert opened.positions[2].status == "missed" and opened.positions[2].late is None
    assert not opened.memos and hidden.positions[0].view is None
    with pytest.raises(ValueError):
        trial.discuss("结论前")
    trial.director("只采纳已提交材料")
    with pytest.raises(ValueError):
        trial.director("重签")
    trial.advance(trial.deadline + timedelta(seconds=shift))
    trial.submit(C, VIEW.model_copy(update={"basis": "不公开的迟交材料"}))
    with pytest.raises(ValueError):
        trial.submit(C, VIEW)
    trial.discuss("留给下一轮")
    snapshot = trial.snapshot()
    missed = snapshot.positions[2]
    assert missed.channel == "qwen" and missed.late and missed.late >= snapshot.deadline
    assert missed.status == "missed" and missed.view is missed.submitted is None
    assert "不公开的迟交材料" not in snapshot.model_dump_json()
    assert [m.kind for m in snapshot.memos] == ["director", "discussion"]
    assert not opened.memos and not opened.positions[2].late
    snapshot.memos.clear()
    assert len(trial.snapshot().memos) == 2
    with pytest.raises(ValidationError):
        missed.status = "absent"
    with pytest.raises(ValueError):
        trial.advance(T0)


def test_reject_duplicate_manager_gpt_c_and_out_of_session_clock():
    for participants in ((), (A, A), (A, Seat("D", "D-1", "openai"))):
        with pytest.raises(ValueError):
            _trial("x", participants, T0)
    with pytest.raises(ValueError):
        Seat("C", "C-1", "openai")
    for when in (
        T0.replace(tzinfo=None),
        T0.replace(hour=8),
        T0.replace(hour=16, minute=53),
        T0.replace(microsecond=1),
    ):
        with pytest.raises(ValueError):
            _trial("x", (A,), when)
    trial = _trial("x", (A,), T0)
    for when in (T0.replace(tzinfo=None), T0 + timedelta(days=1), T0.replace(hour=18)):
        with pytest.raises(ValueError):
            trial.advance(when)


def test_two_dossiers_keep_strategy_verdict_separate_from_manager_reveal():
    a = archive()
    assert not a.read("13:55:59").rounds
    (hc,) = a.read("14:23:59").rounds
    assert [p.status for p in hc.positions] == ["sealed", "absent", "sealed", "absent"]
    (revealed,) = a.read("14:24:00").rounds
    assert [p.view.stance if p.view else None for p in revealed.positions] == [
        "object",
        None,
        "raise",
        None,
    ]
    assert not revealed.memos
    assert len(a.read("14:31:00").rounds[0].memos) == 1
    assert len(a.read("14:38:00").rounds[0].memos) == 2
    assert len(a.read("15:20:00").rounds) == 1
    for at, states in (
        ("15:52:00", ["writing", "writing"]),
        ("16:02:00", ["sealed", "writing"]),
        ("16:19:59", ["sealed", "sealed"]),
    ):
        cy = a.read(at).rounds[1]
        assert cy.topic == "CY" and [p.status for p in cy.positions] == [
            *states,
            "writing",
            "absent",
        ]
        assert all(p.view is None for p in cy.positions) and not cy.memos
    cy = a.read("16:20:00").rounds[1]
    assert [p.status for p in cy.positions] == ["published", "published", "missed", "absent"]
    assert "4.2%" in cy.memos[0].message and cy.positions[2].late is None
    late = a.read("16:41:00").rounds[1]
    assert late.positions[2].late == "16:41:00" and late.positions[2].view is None
    assert late.memos == cy.memos
    assert a.read("17:00:00").rounds[1].memos[1].kind == "discussion"
    assert a.read("14:23:59").rounds == [hc]


@pytest.mark.parametrize(
    "target,excess", [(1, 0), (1199, 0), (1200, 0), (1201, 1), (1360, 160), (10_000, 8800)]
)
def test_precheck_runs_before_other_teams_finish_but_publishes_only_at_t1(target, excess):
    trial = _trial("x", (C, A), T0)
    for seat in (A, C):
        trial.challenge(REVIEW[seat], VIEW.counter, VIEW.invalidated)
    trial.advance(T0 + timedelta(minutes=2))
    trial.submit(C, VIEW.model_copy(update={"stance": "raise", "requestedBp": target}))
    trial.advance(T0 + timedelta(minutes=3))
    trial.check_proposals()
    trial.advance(T0 + timedelta(minutes=4))
    trial.submit(A, VIEW)
    trial.check_proposals()
    held = trial.snapshot()
    assert all(p.rule is p.view is None for p in held.positions)
    trial.advance(trial.deadline)
    revealed = trial.snapshot()
    check = revealed.positions[2].rule
    assert check and (check.at, check.limitBp, check.excessBp) == ("15:55:00", 1200, excess)
    assert revealed.positions[0].view == VIEW and revealed.positions[0].rule is None
    assert revealed.positions[2].view and revealed.positions[2].view.requestedBp == target
    assert not held.memos
    with pytest.raises(ValueError):
        trial.check_proposals()


def test_no_late_check_or_implicit_clearance():
    trial = _trial("x", (A,), T0)
    trial.challenge(REVIEW[A], VIEW.counter, VIEW.invalidated)
    for bad in (None, False, -1, 0, 10_001, 12.5):
        with pytest.raises(ValueError):
            trial.submit(A, VIEW.model_copy(update={"stance": "raise", "requestedBp": bad}))
    with pytest.raises(ValueError):
        trial.submit(A, VIEW.model_copy(update={"requestedBp": 300}))
    trial.submit(A, VIEW.model_copy(update={"stance": "raise", "requestedBp": 300}))
    trial.advance(trial.deadline)
    with pytest.raises(ValueError):
        trial.director("缺少风险检查")
    assert trial.snapshot().positions[0].rule is None
    assert not trial.snapshot().memos


def test_early_observer_cannot_infer_holdings_from_a_precheck():
    a = archive()
    for at in ("14:19:00", "14:20:00", "14:23:59"):
        hc = a.read(at).rounds[0]
        assert all(p.rule is p.view is None for p in hc.positions)
        assert "14:20:00" not in hc.model_dump_json()
    hc = a.read("14:24:00").rounds[0]
    check = hc.positions[2].rule
    assert check and (check.at, check.excessBp) == ("14:20:00", 160)
    assert not hc.memos
    assert check == a.read("14:31:00").rounds[0].positions[2].rule


def test_opposition_cannot_be_delegated_or_receive_a_manager_seat():
    with pytest.raises(ValueError):
        Comparison("x", (A, C), T0, critics=(REVIEW[A], REVIEW[A]))
    with pytest.raises(ValueError):
        Critic("C", "deepseek")
    trial = _trial("x", (A,), T0)
    with pytest.raises(PermissionError):
        trial.challenge(REVIEW[C], "替交", "伪造")
    with pytest.raises(PermissionError):
        trial.challenge(cast(Critic, A), VIEW.counter, VIEW.invalidated)
    with pytest.raises(ValueError):
        trial.challenge(REVIEW[A], VIEW.counter, " ")
    trial.challenge(REVIEW[A], VIEW.counter, VIEW.invalidated)
    with pytest.raises(PermissionError):
        trial.submit(cast(Seat, REVIEW[A]), VIEW)
    trial.advance(T0 + timedelta(minutes=2))
    trial.submit(A, VIEW)
    assert trial.snapshot().positions[0].challenge is None
    trial.advance(trial.deadline)
    reply = trial.snapshot().positions[0]
    assert (
        reply.challenge
        and reply.challenge.at == "15:52:00"
        and reply.challenge.channel == "deepseek"
    )
    assert reply.channel == "openai"
