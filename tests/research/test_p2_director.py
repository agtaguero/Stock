from dataclasses import replace
from datetime import UTC, timedelta

import pytest

from services.research.p2_director import Appointment, Director, Filing, Finding
from services.research.pilot_teams import Seat
from services.simulation.p2_allocation import Budget
from tests.performance.p2_director import (
    ABC,
    APPROVED,
    ARCHIVE,
    BUDGET,
    CASH,
    HEAD,
    NOW,
    PREVIOUS,
    THIS,
    TICK,
    A,
    B,
    C,
    Case,
    cases,
    exercise,
    fresh,
    old,
    render,
)


def test_ai11_stable_receipts_are_synthetic_costless_and_do_not_include_private_input():
    assert render().encode() == ARCHIVE.read_bytes()
    data = exercise()
    assert data["requests"] == data["orders"] == data["spendFen"] == data["realSessions"] == 0
    assert len(data["cases"]) == 20
    assert all(
        x not in render() for x in ("openai", "deepseek", "CIO-1", "A-1", "B-1", "C-1", "token")
    )
    assert data["capacityShares"] == dict(
        before=2500, net=2000, duplicate=2000, insufficientCash=1900, awaitingCancellation=None
    )


def test_late_instructions_do_not_backfill_or_change_the_chiefs_own_record():
    control = Case().run()
    assert control.result and control.active_hold
    assert control.result.raw.cash == 6970
    assert control.result.limited.cash == 7270
    for case in ["both_missed", "team_timeout", "chief_timeout", "late_cash"]:
        decision = cases()[case].run()
        assert decision.result == control.result
        assert decision.active_hold == (case == "team_timeout")
    late = cases()["late_cash"].run()
    assert late.teams[1] == late.chief == Finding("prior", "carried", 1, "late")
    both = cases()["both_missed"].run()
    assert both.teams[1].missed == "quota" and both.chief.missed == "disconnected"


def test_team_cash_and_unused_budget_share_the_same_numbers_but_different_authority():
    cash = cases()["explicit_cash"].run()
    unused = cases()["zero_weight"].run()
    assert cash.result and cash.result == unused.result
    assert cash.teams[1] == Finding("new", "cash", 2)
    assert unused.teams[1] == Finding("unused", "zero_weight")
    assert cash.result.limited.stocks == (400, 520, 300, 1000, 0)
    assert cash.result.limited.cash == 7780
    blank = Case(b=Filing(None, "quota")).run()
    assert blank.blocked == "B/missing" and blank.result is None
    assert blank.teams[1].missed == "quota"
    all_cash = Case(
        a=Filing(None, fresh(ABC[0], CASH)),
        b=Filing(None, fresh(ABC[1], CASH)),
        c=Filing(None, fresh(ABC[2], CASH)),
    ).run()
    assert all_cash.result and all_cash.result.raw.cash == 10000


@pytest.mark.parametrize(
    ("scenario", "why"),
    [
        ("team_expired", "B/expired"),
        ("team_revoked", "B/revoked"),
        ("team_missing", "B/missing"),
        ("chief_expired", "director/expired"),
        ("chief_revoked", "director/revoked"),
        ("chief_missing", "director/missing"),
        ("chief_substitute", "director/term"),
        ("team_unqualified", "B/qualification"),
        ("risk_block", "risk"),
        ("price_stale", "stale"),
        ("revoked_account", "account"),
        ("stopped", "stopped"),
        ("missing_industry", "industry"),
    ],
)
def test_incomplete_evidence_does_not_synthesize_weights(scenario, why):
    row = cases()[scenario].run()
    assert row.blocked == why and not row.active_hold and row.result is None


def test_every_change_of_permission_or_consent_before_use_is_checked_again():
    case = cases()["both_missed"]
    for what in ("chief", "A", "B", "C"):
        for field in ("eligible", "permitted"):
            if what == "chief":
                gate = replace(APPROVED, chief=replace(APPROVED.chief, **{field: False}))
            else:
                gates = list(APPROVED.seats)
                i = "ABC".index(what)
                gates[i] = replace(gates[i], **{field: False})
                gate = replace(APPROVED, seats=tuple(gates))
            d = replace(case, checks=gate).run()
            assert d.result is None and not d.active_hold
            assert d.blocked == ("director" if what == "chief" else what) + (
                "/qualification" if field == "eligible" else "/permission"
            )
    assert replace(case, checks=replace(APPROVED, reconciled=False)).run().blocked == "unsettled"
    with pytest.raises(ValueError):
        replace(APPROVED, account=1)
    with pytest.raises(ValueError):
        replace(APPROVED.seats[1], permitted=None)


def test_delayed_wake_never_opens_a_closed_window_and_utc_inputs_preserve_order():
    with pytest.raises(PermissionError):
        Case().run(THIS.director - TICK)
    assert Case().run(THIS.director).result
    assert Case().run(THIS.next_print - TICK).result
    for stamp in (THIS.next_print, THIS.next_print + timedelta(days=1)):
        denied = Case().run(stamp)
        assert denied.result is None and denied.blocked == "print_seen"
    assert Case().run(NOW.astimezone(UTC)) == Case().run(NOW)
    with pytest.raises(ValueError):
        Case().run(NOW.replace(tzinfo=None))
    with pytest.raises(ValueError):
        replace(THIS, team=THIS.director)
    with pytest.raises(ValueError):
        replace(THIS, next_print=THIS.director)


def test_revocation_and_expiration_are_inclusive_and_supersession_never_falls_back():
    prev = old(ABC[1], B)
    for key, reason in (("until", "expired"), ("revoked_at", "revoked")):
        for attempt in (
            Filing(replace(prev, **{key: NOW}), "quota"),
            Filing(prev, replace(fresh(ABC[1], CASH), **{key: NOW})),
        ):
            check = Case(b=attempt)
            assert check.run(NOW - TICK).result
            assert check.run(NOW).blocked == "B/" + reason
            assert check.run(NOW + TICK).result is None
    wrong = replace(fresh(ABC[1], B), number=1)
    assert Case(b=Filing(prev, wrong)).run().blocked == "B/revision"
    wrong = replace(prev, number=2)
    assert Case(b=Filing(prev, wrong)).run().blocked == "B/window"
    expired = replace(old(HEAD, BUDGET), until=NOW)
    assert (
        Case(chief=Filing(expired, fresh(HEAD, BUDGET))).run().blocked
        == "director/requires_allocation_review"
    )


def test_past_versions_must_have_been_eligible_at_their_own_cutoff():
    late = replace(old(ABC[0], A), sealed=PREVIOUS.team)
    assert Case(a=Filing(late, "timeout")).run().blocked == "A/not_prior"
    for stamp in (PREVIOUS.team - TICK, PREVIOUS.director):
        bad = replace(old(HEAD, BUDGET), sealed=stamp)
        assert Case(chief=Filing(bad, "disconnected")).run().blocked == "director/not_prior"
    assert Case(c=Filing(fresh(ABC[2], C), "quota")).run().blocked == "C/not_prior"
    hidden = replace(fresh(ABC[2], CASH), sealed=NOW + TICK)
    row = Case(c=Filing(old(ABC[2], C), hidden)).run()
    assert row.result == Case().run().result and row.teams[2].missed == "timeout"


def test_manager_director_and_laboratory_are_not_interchangeable():
    for seat in (Seat("A", "A-1", "openai"), ABC[1], ABC[2]):
        assert Case(a=Filing(None, fresh(seat, B))).run().blocked == "A/term"
    assert Case(c=Filing(None, fresh(Seat("C", "C-1", "qwen"), C))).run().blocked == "C/term"
    with pytest.raises(ValueError):
        Seat("C", "C-1", "openai")
    with pytest.raises(PermissionError):
        fresh(Seat("D", "D-1", "openai"), B)
    with pytest.raises(PermissionError):
        fresh(HEAD, B)
    with pytest.raises(PermissionError):
        fresh(ABC[0], BUDGET)
    with pytest.raises(PermissionError):
        replace(APPROVED, seats=APPROVED.seats[::-1])
    with pytest.raises(PermissionError):
        replace(APPROVED, chief=Appointment(ABC[0], True, True))
    assert (
        Case(checks=replace(APPROVED, chief=Appointment(Director(HEAD.term), True, True)))
        .run()
        .result
        is None
    )


def test_new_allocation_cannot_be_smuggled_into_a_renewal():
    old_budget = old(HEAD, BUDGET)
    arrive_early = replace(fresh(HEAD, BUDGET), sealed=THIS.team - TICK)
    assert Case(chief=Filing(old_budget, arrive_early)).run().blocked == "director/window"
    assert Case(chief=Filing(old_budget, replace(arrive_early, sealed=THIS.team))).run().active_hold
    proposal = fresh(HEAD, Budget((4000, 3100, 1900), 1000))
    assert (
        Case(chief=Filing(old_budget, proposal)).run().blocked
        == "director/requires_allocation_review"
    )
    assert Case(chief=Filing(None, proposal)).run().blocked == "director/requires_allocation_review"
