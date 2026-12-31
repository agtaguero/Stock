"""Paired availability, interventions, shared roles and authority over fixed synthetic facts."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import FrozenInstanceError, replace
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

import pytest

from services.quant.pilot_holdout import AlreadySeen
from services.research import p2_pairing, p2_roles
from services.research.p2_pairing import (
    Exposure,
    Holdout,
    exercise,
    fixture,
    interventions,
    opening,
    score,
)
from services.research.pilot_resources import DailyQueue
from services.research.pilot_teams import T1, Board, Seat


def test_closed_report_no_account_channel_storage_or_tool_transport(monkeypatch):
    def fail(*args, **kwargs):
        pytest.fail("pairing must not access a real service, file, process or store")

    for method in (
        "builtins.open",
        "os.open",
        "socket.getaddrinfo",
        "socket.socket.connect",
        "subprocess.Popen",
        "sqlite3.connect",
        "services.research.model_probe.probe_local",
    ):
        monkeypatch.setattr(method, fail)
    result = exercise()
    assert result == exercise()
    assert result == dict(
        assigned=20,
        ontimeA=18,
        ontimeB=19,
        ontimeABp=9000,
        ontimeBBp=9500,
        common=17,
        correctA=16,
        correctB=15,
        rateABp=9412,
        rateBBp=8824,
        zeroInsufficient=True,
        sharedDedup=True,
        interventionExcluded=True,
        exposed=3,
        strictCommon=14,
        errorsRetained=3,
        simulatedFeeFen=98,
        holdoutBlocked=True,
        separateReview=True,
        reviewCannotSign=True,
        writeBlocked=True,
        cIndependent=True,
        privateReadBlocked=True,
        externalRequests=0,
        spentFen=0,
    )
    assert all(type(v) in (int, bool) for v in result.values())
    assert type(result["spentFen"]) is type(result["externalRequests"]) is int
    with pytest.raises(TypeError):
        exercise(answers="not accepted")


def test_full_denominator_and_paired_denominator_differ_and_zero_has_no_rate():
    rows = fixture()
    assert len(rows) == 39
    base = score(rows)
    assert base.common == set(range(1, 18))
    assert base.simulated_fee_fen == 2 * 19 + 3 * 20
    assert base.rates == tuple(
        int((Decimal(n) / 17 * 10_000).quantize(Decimal(1), rounding=ROUND_HALF_UP))
        for n in (16, 15)
    )
    assert {(r.channel, r.number) for r in rows if not r.correct} == {
        ("openai", 2),
        ("deepseek", 7),
        ("deepseek", 14),
    }
    # Only one side of each item is returned, even though both models have answers.
    disjoint = score(tuple(r for r in rows if bool(r.number % 2) == (r.channel == "openai")))
    assert disjoint.ontime_a and disjoint.ontime_b and not disjoint.common
    assert disjoint.rates == score(()).rates == (None, None)
    only_right = score(tuple(r for r in rows if r.channel == "deepseek"))
    assert only_right.ontime_b == 19 and only_right.ontime_a == 0
    assert only_right.simulated_fee_fen == 60 and only_right.rates == (None, None)


def test_facts_and_receipt_clock_each_change_only_the_corresponding_scores(monkeypatch):
    rows = fixture()
    base = score(rows)
    # B18 is received exactly at the exclusive deadline, A19 one second late.
    b18 = next(r for r in rows if r.number == 18 and r.channel == "deepseek")
    assert opening(19) == b18.received
    earlier = replace(b18, received=b18.received - timedelta(microseconds=1))
    revised = score(tuple(earlier if r is b18 else r for r in rows))
    assert revised.ontime_b == 20 and revised.common == base.common | {18}
    assert (revised.correct_a, revised.correct_b) == (17, 16)
    monkeypatch.setattr(p2_pairing, "_FACTS", ((121, 20), *p2_pairing._FACTS[1:]))
    corrected = score(rows)
    assert corrected.common == base.common
    assert (corrected.correct_a, corrected.correct_b, corrected.errors) == (15, 14, 5)


def test_each_exposed_window_exits_the_pair_but_the_attempts_and_costs_stay():
    rows = fixture()
    events = interventions()
    base = score(rows)
    for number, cause, event in zip(
        (2, 7, 14), ("summary", "budget", "material"), events, strict=True
    ):
        assert event.cause == cause
        revised = score(rows, (event, event))
        assert revised.common == base.common - {number}
        assert revised.excluded == {number}
        assert (revised.ontime_a, revised.ontime_b) == (18, 19)
        assert (revised.errors, revised.simulated_fee_fen) == (3, 98)
    all_three = score(rows, events)
    assert all_three.common == base.common - {2, 7, 14}
    assert all_three.rates == (10_000, 10_000)
    assert all_three.errors == 3 and all_three.simulated_fee_fen == 98
    assert score(rows) == base


def test_exposure_cannot_taint_a_previously_sealed_reply_or_spill_into_the_next_item():
    rows = fixture()
    first = opening(1)
    # A seals at +20, B at +35. An unknown same-instant ordering is excluded.
    event = Exposure("openai", "summary", first + timedelta(seconds=20), opening(2))
    assert score(rows, (event,)).excluded == {1}
    later = replace(event, start=event.start + timedelta(microseconds=1))
    assert not score(rows, (later,)).excluded
    assert score(rows, (replace(later, recipient="deepseek"),)).excluded == {1}
    spans = replace(event, end=opening(4))
    assert score(rows, (spans,)).excluded == {1, 2, 3}
    all_windows = replace(event, start=first, end=T1)
    assert score(rows, (all_windows,)).rates == (None, None)
    with pytest.raises(ValueError):
        replace(event, start=event.end)
    with pytest.raises(ValueError):
        replace(event, cause="ignored")
    with pytest.raises(ValueError):
        replace(event, start=first.replace(tzinfo=None))


def test_roles_and_replays_do_not_replace_a_lead_or_increase_the_evidence_count():
    rows = fixture()
    base = score(rows)
    a2 = next(r for r in rows if r.number == 2 and r.channel == "openai")
    reviewer = replace(a2, role="reviewer", net_fen=156)
    replacement = replace(reviewer, number=20, received=opening(20), net_fen=230)
    # A more accurate reviewer and a substitute for A's missed item each cost
    # two fictional fen. An exact retransmission of the same review costs zero.
    revised = score((replacement, reviewer, *rows[::-1], reviewer, *rows))
    assert revised == replace(base, simulated_fee_fen=102)
    with pytest.raises(ValueError, match="冲突回执"):
        score((*rows, replace(a2, net_fen=156)))


@pytest.mark.parametrize(
    "change",
    [
        dict(number=0),
        dict(number=True),
        dict(number=21),
        dict(received=opening(1) - timedelta(seconds=1)),
        dict(model="not-pinned"),
        dict(role="proxy"),
        dict(channel="qwen"),
        dict(simulated_fee_fen=3),
        dict(net_fen=100.0),
        dict(net_fen=True),
        dict(received=opening(1).replace(tzinfo=None)),
    ],
)
def test_unregistered_amounts_channels_roles_or_timing_are_rejected(change):
    with pytest.raises(ValueError):
        replace(fixture()[0], **change)


def test_racing_for_one_holdout_then_changing_role_or_exposure_never_refreshes_it():
    holdout = Holdout()
    rows = fixture()

    def claim(i):
        try:
            return i, holdout.disclose(i, rows)
        except AlreadySeen:
            return i, None

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = dict(pool.map(claim, [1, 2]))
    ((winner, archive),) = [(op, reply) for op, reply in replies.items() if reply]
    assert holdout.disclose(winner, rows[::-1]) is archive
    with pytest.raises(FrozenInstanceError):
        archive[0].net_fen = 777
    assert score(archive, interventions()).excluded == {2, 7, 14}
    with pytest.raises(AlreadySeen):
        holdout.disclose(3, (replace(rows[0], role="reviewer"),))
    with pytest.raises(ValueError, match="不得修改"):
        holdout.disclose(winner, rows[1:])
    assert holdout.disclose(winner, rows) is archive


def test_c_can_work_without_any_gpt_seat_or_private_read(monkeypatch):
    def forbidden(*args):
        pytest.fail("C needs only its own approved operator")

    monkeypatch.setattr(Board, "read", forbidden)
    c = Seat("C", "C-1", "deepseek")
    board = Board((c,))
    queue = DailyQueue()
    for owner in ("A", "B", "D", "institution"):
        queue.disable(owner)
    assert p2_roles._independent_c(board, c, queue)
    board.advance(T1)
    assert board.publish()["C"].decision.startswith("低于基准的比例为 2500")
    assert queue.available("C") == 14


def test_a_and_its_counterparty_cannot_read_one_anothers_context(monkeypatch):
    seen = []
    original = Board.read

    def observe(board, actor, owner, purpose):
        try:
            return original(board, actor, owner, purpose)
        except PermissionError:
            seen.append((actor.term, board._seats[owner].term))
            raise

    monkeypatch.setattr(Board, "read", observe)
    assert p2_roles.role_checks()["privateReadBlocked"]
    assert set(seen) == {
        ("A-1", "A-counter"),
        ("A-counter", "A-1"),
        ("Astra-review", "A-1"),
        ("Astra-review", "A-counter"),
        ("B-1", "A-1"),
        ("C-1", "A-1"),
    }
