"""Joint team and cloud accounting. Independent datastores, mocked profiles, no service."""

import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from itertools import product
from threading import Barrier
from typing import Any

import pytest

from services.research.p2_reservations import Reading
from services.research.p2_team_limits import CLOSE, TeamBook
from services.research.pilot_cloud import Blocked
from tests.performance.p2_reservations import need
from tests.performance.team_limits import (
    DAILY,
    GRANTS,
    OUT,
    SUBMIT,
    limits,
    reference,
    result,
    timeline,
)

FULL = limits(20, 20)


def test_joint_matrix_keeps_each_outcome_and_the_dropped_worker(tmp_path):
    frozen = json.loads(OUT.read_text())
    assert frozen["cases"] == 2646
    totals = Counter()
    rows = []
    for g, k in product(GRANTS, range(21)):
        row = reference(g, k)
        rows.append(dict(grant=g, capacity=k, **row))
        # The CLI exhausts both windows. In CI exercise every distinct capacity,
        # alternating which window binds, and count all equal minima analytically.
        folder = tmp_path / f"grant{g}-limit{k}"
        folder.mkdir()
        s, w = (20, k) if k % 2 else (k, 20)
        assert result(folder, g, s, w) == row
        same = (21 - k) ** 2 - (20 - k) ** 2
        totals["admitted"] += same * len(row["winners"])
        for key, value in row["refusals"].items():
            totals[key] += same * value
    assert frozen["byLimit"] == rows
    assert frozen["totals"] == dict(totals)
    assert sum(totals.values()) == 2646 * 18
    steps = timeline()
    assert steps == frozen["timeline"]
    assert [s["slots"] for s in steps] == [0, 2, 2, 1, 2, 2, 1, 0]
    assert steps[3]["spent"] == [0, 0, 0] and steps[3]["available"][3] == 14
    assert steps[5]["unknown"] == [10, 11] and steps[5]["queued"] == 0
    assert steps[-1]["pending"] == [0, 0, 0] and steps[-1]["spent"] == [1, 0, 1]
    assert steps[-1]["available"] == [9, 15, 15, 14, 9, 10]


def test_grant_is_exact_once_across_connections_and_never_moves_matching_funds(tmp_path):
    with TeamBook(tmp_path, DAILY) as a, TeamBook(tmp_path, DAILY[::-1]) as b:
        assert a.balance(99).unallocated == 35
        invalid: tuple[Any, ...] = (0, True, -1, 1.0, 36)
        for amount in invalid:
            with pytest.raises(Blocked):
                b.grant_e(amount, 99)
        assert a.grant_e(10, 100) and not b.grant_e(10, 100)
        with pytest.raises(Blocked):
            b.grant_e(9, 100)
        assert b.balance(100).unallocated == 25
        b.reserve(SUBMIT, FULL, 101)
        before = a.balance(101)
        assert sum(ac.allowance for ac in before.accounts[1:4]) == 45
        assert before.accounts[-1].available == 0
        assert not a.grant_e(10, 102)
        a.stop_e(102)
        assert b.balance(102).unallocated == 25
        assert b.balance(102).accounts[:-1] == before.accounts[:-1]
        assert b.balance(102).accounts[-1].disabled
        assert b.usage("openai", 102).waiting == 8
        with pytest.raises(Blocked):
            b.grant_e(10, 102)
        assert not b.reserve((31, 32), FULL, 102)


def test_stop_only_releases_unsent_holds_a_late_zero_still_costs_a_call(tmp_path):
    with TeamBook(tmp_path, DAILY) as book:
        book.grant_e(3, 100)
        assert book.reserve((21, 22), FULL, 100) == (21, 22)
        ticket = need(book.claim(21, FULL, 101))
        book.stop_e(102)
        assert book.balance(102).occupied == 1
        assert book.usage("openai", 102).unknown == 1
        assert not book.reserve((21, 22, 23), FULL, 103)
        assert [e.status for e in book.entries()] == ["unknown", "released", "refused"]
        assert book.entries()[-1].reason == "day_stopped"
        assert book.settle(Reading(ticket, 1, 0), 104)
        assert not book.settle(Reading(ticket, 1, 0), 104)
        assert book.balance(104).occupied == 0
        e = book.balance(104).accounts[-1]
        assert e.settled == 1 and e.available == 0
        assert book.usage("openai", 104).short_spent == 0


def test_two_connections_cannot_take_the_same_daily_place(tmp_path):
    gate = Barrier(2, timeout=10)

    def reserve(number):
        with TeamBook(tmp_path, DAILY) as book:
            gate.wait()
            fresh = book.grant_e(1, 100)
            return fresh, book.reserve((number,), FULL, 100)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(reserve, (21, 22)))
    assert sum(f for f, _ in results) == 1
    assert sum(len(ns) for _, ns in results) == 1
    with TeamBook(tmp_path, DAILY) as b:
        assert b.balance(100).accounts[-1].queued == 1
        assert b.usage("openai", 100).held == 1
        assert {e.reason for e in b.entries()} == {"ok", "day_limit"}


def test_race_across_three_paths_then_crash_freezes_both_slots(tmp_path):
    gate = Barrier(3, timeout=10)

    def take(number):
        with TeamBook(tmp_path, DAILY) as b:
            gate.wait()
            return b.claim(number, FULL, 102)

    with TeamBook(tmp_path, DAILY) as b:
        assert len(b.reserve((11, 6, 10), FULL, 101)) == 3
        with ThreadPoolExecutor(max_workers=3) as pool:
            tickets = [t for t in pool.map(take, (11, 6, 10)) if t]
        assert len(tickets) == b.balance(102).occupied == 2
        b.recover(103)
        assert b.balance(103).occupied == 2
        assert sum(a.unknown for a in b.balance(103).accounts) == 2
        assert sum(a.queued for a in b.balance(103).accounts) == 0
        assert b.reserve((11, 6, 10), FULL, 104) == ()
        for i, t in enumerate(tickets, 1):
            assert b.settle(Reading(t, i, 1), 105)
        assert b.balance(105).occupied == 0


def test_changed_day_or_role_cannot_borrow_an_existing_book(tmp_path):
    e = DAILY[-1]
    with TeamBook(tmp_path, DAILY) as b:
        assert not b.reserve((32,), FULL, 100)
        assert b.entries()[0].reason == "day_unassigned"
        b.grant_e(1, 101)
        assert not b.reserve((32,), FULL, 101)
        assert b.reserve((21,), FULL, 101) == (21,)
    for job in (
        replace(e.job, role="D"),
        replace(e.job, controlled=True),
        replace(e.job, role="comparison"),
        replace(e.job, due=CLOSE + 1),
    ):
        with pytest.raises(Blocked):
            TeamBook(tmp_path, (*DAILY[:-1], replace(e, job=job)))
    with TeamBook(tmp_path, DAILY) as b:
        ticket = need(b.claim(21, FULL, 101))
        # No grant, new work, or fresh slot after this Shanghai day.
        for now in (CLOSE, CLOSE + 86400):
            with pytest.raises(Blocked):
                b.grant_e(1, now)
            with pytest.raises(Blocked):
                b.reserve((22,), FULL, now)
            assert b.claim(21, FULL, now) is None
            assert all(a.disabled for a in b.balance(now).accounts)
        assert b.balance(now).occupied == 1
        assert b.settle(Reading(ticket, 23, 1), now)
        assert b.balance(now).occupied == 0


def test_resized_or_revoked_cloud_channel_releases_only_unsent_counts(tmp_path):
    with TeamBook(tmp_path, DAILY) as b:
        b.grant_e(3, 100)
        b.reserve((21, 22, 23, 6), FULL, 101)
        first = need(b.claim(21, limits(1, 5), 102))
        assert b.balance(102).accounts[-1].available == 2
        assert [r.status for r in b.entries()] == ["reserved", "sent", "released", "released"]
        b.stop(103, "openai")
        assert b.balance(103).accounts[-1].available == 2
        assert b.balance(103).occupied == 1
        assert b.reserve((24,), FULL, 104) == ()
        assert b.entries()[-1].reason == "paused"
        assert b.claim(6, FULL, 104) is not None
        assert b.balance(104).occupied == 2
        assert b.settle(Reading(first, 101, 0), 105)
        assert b.balance(105).accounts[-1].available == 2


def test_critical_release_returns_an_unsent_count_but_protects_comparisons(tmp_path):
    roster = tuple(replace(s, deferrable=s.job.number == 21) for s in DAILY)
    with TeamBook(tmp_path, roster) as b:
        b.grant_e(1, 100)
        b.reserve((4, 21), FULL, 101)
        assert b.balance(101).accounts[-1].available == 0
        assert b.reserve((11,), limits(4, 4), 102) == (11,)
        assert b.balance(102).accounts[-1].available == 1
        assert b.balance(102).accounts[2].available == 14
        assert b.entries()[-1].reason == "priority_11"
        assert b.reserve((21, 22), FULL, 103) == (22,)


def test_restored_copy_and_stale_worker_cannot_continue(tmp_path):
    clone = tmp_path / "copy"
    clone.mkdir()
    with TeamBook(tmp_path, DAILY) as book, TeamBook(tmp_path, DAILY) as old:
        book.grant_e(10, 100)
        book.reserve(SUBMIT, FULL, 100)
        ticket = need(book.claim(11, FULL, 100))
        book.restore(clone)
        book.recover(101)
        with pytest.raises(Blocked):
            old.grant_e(10, 101)
        with pytest.raises(Blocked):
            old.claim(6, FULL, 101)
    with TeamBook(clone, DAILY) as copy:
        assert copy.balance(101).occupied == 1
        assert copy.balance(101).unallocated == 25
        assert all(a.disabled for a in copy.balance(101).accounts)
        with pytest.raises(Blocked):
            copy.grant_e(10, 101)
        with pytest.raises(Blocked):
            copy.settle(Reading(ticket, 1, 1), 101)
        assert copy.claim(6, FULL, 101) is None
