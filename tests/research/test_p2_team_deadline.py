"""Synthetic proof-to-target handoff. No client, credential or account."""

import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from itertools import product
from threading import Barrier

import pytest

from services.research.p2_reconcile import Review
from services.research.p2_team_deadline import JOBS, T1, USE, TeamReview
from services.research.pilot_cloud import Blocked
from tests.performance.p2_director import ABC, APPROVED, B, old
from tests.performance.p2_reconcile import control, reading
from tests.performance.p2_team_deadline import (
    MANAGER,
    OUT,
    TIMES,
    enumerate_runs,
    evidence,
    grant,
    prepare,
)


def test_every_arrival_pattern_and_independent_clock():
    data = enumerate_runs()
    assert data == json.loads(OUT.read_text(encoding="utf-8"))
    assert data["synthetic"]
    assert data["base"] == "2027-01-08T15:45:20+08:00"
    assert data["samples"] == [159, 160, 281]
    assert data["jobs"] == [["openai", "B"], ["deepseek", "B-counter"], ["qwen", "comparison"]]
    counts = Counter()
    for row, times in zip(data["matrix"], product((158, 159, 160, None), repeat=4), strict=True):
        assert row["times"] == list(times)
        expected = []
        for off in (0, 2):
            x, y = times[off : off + 2]
            expected.append(None if x is None or y is None else max(x, y))
        assert row["ready"] == [*expected, 121]
        # A deadline independent of the handoff code: two, one or no whole
        # seconds left, with an explicit incomplete bucket and no weighting.
        last = None if None in times else max(t for t in times if t is not None)
        counts[last] += 1
        ok = last == 158
        outcome = data["outcomes"][row["outcome"]]
        assert outcome["signature"] == (None if last is None else last + 1)
        assert outcome["response"] == ("signed" if ok else "waiting" if last is None else "closed")
        assert outcome["seal"] == dict(
            aim="cash" if ok else None, at=159 if ok else None, stopped=False, withdrawn=False
        )
        assert outcome["manager"]["source"] == ("new" if ok else "prior")
        assert outcome["manager"]["version"] == (2 if ok else 1)
        assert (
            outcome["held"] and outcome["chief"]["source"] == "new" and outcome["blocked"] is None
        )
        assert outcome["cashBp"] == (7780 if ok else 7270)
        stamps = (times[:2], times[2:], (120, 121))
        for cut, ids in zip((159, 160, 281), row["receipts"], strict=True):
            for (s, m), i in zip(stamps, ids, strict=True):
                state = data["states"][i]
                stream = s is not None and s <= cut
                meter = m is not None and m <= cut
                assert state == dict(
                    calls=2,
                    tokens=200 + 270 * stream,
                    streams=1 + stream,
                    meters=1 + meter,
                    held=0 if meter else 2,
                    short=0,
                    weekly=1 + 2 * meter,
                    slots=int(not meter),
                    tools=1,
                    conclusions=int(stream and meter),
                    closed=None,
                    usable=stream and meter,
                )
    assert counts == {158: 1, 159: 15, 160: 65, None: 175}


def test_alternative_histories():
    data = json.loads(OUT.read_text())
    rows = data["variants"]
    assert len(rows) == 19 and TIMES == (158, 159, 160, None)

    def end(k):
        return data["outcomes"][rows[k]["outcome"]]

    def ledger(k, step, p):
        return data["states"][rows[k]["receipts"][step][p]]

    assert end("base") == end("comparison") == end("emptyComparison")
    assert ledger("emptyComparison", 2, 2)["held"] == 2
    assert ledger("comparison", 2, 2)["closed"] == "revoked"
    assert end("onlyComparison")["signature"] is None
    assert end("base")["manager"]["reason"] == "cash"
    assert end("renew")["cashBp"] == end("none")["cashBp"] == end("foreign")["cashBp"] == 7270
    assert end("renew")["manager"]["reason"] == "target"
    for k, reason in [("none", "unsigned"), ("foreign", "other")]:
        assert end(k)["response"] == reason
        assert end(k)["manager"]["source"] == "prior"
    for k in ("missing", "expired", "revoked"):
        assert end(k)["blocked"] == f"B/{k}" and end(k)["cashBp"] is None
    for k in ("remove", "withdraw", "expiry", "restart"):
        assert end(k)["seal"]["withdrawn"]
        assert end(k)["blocked"] == "B/permission" and end(k)["cashBp"] is None
    assert end("remove")["seal"]["at"] is None
    assert end("withdraw")["seal"]["at"] == end("expiry")["seal"]["at"] == 159
    assert end("stop")["blocked"] == "stopped" and end("stop")["manager"] is None
    for k in ("lateMeter", "restart"):
        assert ledger(k, 1, 1)["held"] == 2 and ledger(k, 1, 1)["weekly"] == 1
        assert ledger(k, 2, 1)["held"] == 0 and ledger(k, 2, 1)["weekly"] == 3
    assert end("lateMeter")["signature"] == 181 and end("lateMeter")["response"] == "closed"
    assert end("restart")["signature"] is None and ledger("restart", 2, 1)["closed"] == "restart"
    assert not end("director")["held"] and end("director")["chief"]["missed"] == "late"
    assert end("director")["cashBp"] == 7780
    assert end("dual")["chief"]["source"] == end("dual")["manager"]["source"] == "prior"
    assert end("budget")["blocked"] == "director/expired" and end("budget")["manager"] is None


def complete(run):
    tickets = prepare(run)
    for p, _ in JOBS:
        evidence(run, tickets[p], 1, 158)
        assert not run.apply(p, "verdict", grant(p), 158)
        evidence(run, tickets[p], 0, 158)
        assert run.apply(p, "verdict", grant(p), 158)
    return tickets


def sign(run, at, actor=MANAGER, aim="cash"):
    return run.sign(actor, aim, grant("openai"), grant("deepseek"), at)


def test_clock_does_not_rewind_after_denied_seal_and_nobody_sees_a_target(tmp_path):
    with TeamReview(tmp_path, MANAGER) as run:
        complete(run)
        assert sign(run, 158) == "waiting"
        with pytest.raises(PermissionError):
            run.publish(159)
        with pytest.raises(ValueError):
            sign(run, 158)
        assert sign(run, 159, ABC[0]) == "other"
        assert sign(run, 159, replace(MANAGER)) == "other"
        assert sign(run, 160) == "closed"
        with pytest.raises(ValueError):
            sign(run, 159)
        assert run.publish(160).aim is None


def test_different_job_and_copy_are_not_interchangeable(tmp_path):
    with pytest.raises(Blocked):
        TeamReview(tmp_path, ABC[2])
    with Review(tmp_path) as compare, TeamReview(tmp_path, MANAGER) as run:
        other = compare.handoff("openai", "tool", control("openai"), 101)
        assert other
        assert run.handoff("openai", "tool", grant("openai"), 101)
        with pytest.raises(Blocked):
            run.meter(reading(other), 101)
        assert run.handoff("deepseek", "tool", control("deepseek"), 101) is None
        assert run.state("deepseek", 101).closed
        assert sign(run, 159) == "blocked"


@pytest.mark.parametrize("at", [159, 160, 281])
def test_conflicting_receipt_after_signature_invalidates_use_not_spend(tmp_path, at):
    with TeamReview(tmp_path, MANAGER) as run:
        t = complete(run)["openai"]
        assert sign(run, 159) == "signed"
        assert run.meter(replace(reading(t), units=1), at) == "conflict"
        result, _, checks = run.handover(
            APPROVED, old(MANAGER, B), USE, analyst=grant("openai"), counter=grant("deepseek")
        )
        assert result.at == 159 and result.withdrawn and not checks.seats[1].permitted
        assert run.state("openai", USE).weekly == 3


def test_seal_survives_clean_reopen_not_restore_and_cannot_be_replaced(tmp_path):
    dst = tmp_path / "copy"
    dst.mkdir()
    with TeamReview(tmp_path, MANAGER) as run:
        ticket = complete(run)["openai"]
        assert sign(run, 159) == "signed"
        run.restore(dst)
    with TeamReview(tmp_path, MANAGER) as original, TeamReview(dst, MANAGER) as copy:
        original.recover(159)
        assert sign(original, 159, aim="renew") == "sealed"
        assert original.publish(T1).aim == "cash"
        assert sign(copy, 159) == "blocked"
        with pytest.raises(Blocked):
            copy.meter(reading(ticket), 159)
        report = copy.publish(T1)
        assert report.stopped and report.aim is None
        for at in [T1, 280, 282]:
            with pytest.raises(PermissionError):
                original.handover(
                    APPROVED,
                    old(MANAGER, B),
                    at,
                    analyst=grant("openai"),
                    counter=grant("deepseek"),
                )
        with pytest.raises(PermissionError):
            original.handover(
                replace(
                    APPROVED,
                    seats=(
                        APPROVED.seats[0],
                        replace(APPROVED.seats[1], seat=replace(MANAGER)),
                        APPROVED.seats[2],
                    ),
                ),
                old(MANAGER, B),
                USE,
                analyst=grant("openai"),
                counter=grant("deepseek"),
            )


def test_no_seal_with_incomplete_revoked_or_substituted_dissent(tmp_path):
    with TeamReview(tmp_path, MANAGER) as run:
        tickets = prepare(run)
        for p, _ in JOBS:
            evidence(run, tickets[p], 0, 158)
            if p != "deepseek":
                evidence(run, tickets[p], 1, 158)
                assert run.apply(p, "verdict", grant(p), 158)
        assert sign(run, 159) == "waiting"
        evidence(run, tickets["deepseek"], 1, 159)
        assert run.apply("deepseek", "verdict", grant("deepseek"), 159)
        assert sign(run, 159) == "waiting"
        assert run.publish(T1).aim is None


def test_change_of_permissions_before_submission_locks_the_role(tmp_path):
    with TeamReview(tmp_path, MANAGER) as run:
        complete(run)
        assert run.sign(MANAGER, "cash", grant("openai"), grant("qwen"), 159) == "blocked"
        assert sign(run, 159) == "blocked"
        assert run.state("deepseek", 159).closed
        assert run.publish(T1).withdrawn


def test_sign_once_across_connections(tmp_path):
    with TeamReview(tmp_path, MANAGER) as run:
        complete(run)
        barrier = Barrier(2)

        def worker(aim):
            with TeamReview(tmp_path, MANAGER) as second:
                barrier.wait(timeout=15)
                return sign(second, 159, aim=aim)

        aims = ("cash", "renew")
        with ThreadPoolExecutor(max_workers=2) as pool:
            decisions = list(pool.map(worker, aims))
        assert sorted(decisions) == ["sealed", "signed"]
        assert run.publish(T1).aim == aims[decisions.index("signed")]
