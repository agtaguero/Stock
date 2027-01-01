"""Reservation priority is decided in the local test ledger only. No model traffic."""

import json
import sqlite3
from dataclasses import replace
from multiprocessing import get_context
from pathlib import Path

import pytest

from services.research.p2_reservations import Book, Reading
from services.research.pilot_cloud import Blocked
from tests.performance.cloud_priority import ALLOW, BASE, FIRST, OUT, limits, render, roster
from tests.performance.p2_reservations import POOL, need
from tests.performance.p2_routing import ONE, alter, listed, probes

OPTIONAL = roster(ALLOW[-1])
TIGHT = limits(7, 7)


def edit(steps, n, **changes):
    return tuple(replace(s, **changes) if s.job.number == n else s for s in steps)


def change(steps, n, **changes):
    j = next(s.job for s in steps if s.job.number == n)
    return edit(steps, n, job=replace(j, **changes))


def row(q, n):
    return next(e for e in q.entries() if e.number == n)


def test_full_two_window_enumeration():
    replay = render()
    assert replay.encode() == OUT.read_bytes()
    data = json.loads(replay)
    assert data["summary"] == {
        "both": 110,
        "cases": 676,
        "changed": 154,
        "director": 44,
        "neither": 470,
        "risk": 52,
    }
    assert data["liveRequests"] == data["orders"] == data["paidFen"] == 0


@pytest.mark.parametrize("n", [3, 4, 5, 6, 7, 8, 9, 10, 11, 13])
def test_no_implicit_delegation(n):
    with pytest.raises(Blocked):
        edit(OPTIONAL, n, deferrable=True)
    with pytest.raises(Blocked):
        change(OPTIONAL, 1, controlled=True)
    with pytest.raises(Blocked):
        edit(OPTIONAL, 1, deferrable=1)


def test_no_retrospective_permission_or_automatic_resumption(tmp_path):
    with Book(tmp_path, OPTIONAL) as q:
        assert len(q.reserve(FIRST, (BASE,), 100)) == 5
        assert q.reserve((11, 13), (TIGHT,), 101) == (11, 13)
        assert row(q, 1).reason == row(q, 2).reason == "priority_11"
        assert row(q, 12).status == "reserved"
        assert q.claim(1, POOL, 102) is None
        assert q.claim(4, (TIGHT,), 102) is None
        assert q.claim(11, (replace(TIGHT, zero_extra=False),), 103) is None
        assert q.usage("openai", 103).held == 0
        assert not q.reserve(FIRST + (11, 13), POOL, 104)
        q.stop(105)
    with pytest.raises(Blocked):
        Book(tmp_path, roster(()))


def test_restore_has_no_grants(tmp_path):
    dest = tmp_path / "archive"
    dest.mkdir()
    with Book(tmp_path, OPTIONAL) as q:
        q.reserve(FIRST, (BASE,), 100)
        q.restore(dest)
    with Book(dest, OPTIONAL) as copy:
        assert not copy.reserve((11, 13), (TIGHT,), 101)
        assert copy.usage("openai", 101).frozen
        assert all(row(copy, n).reason == "restore" for n in FIRST)


@pytest.mark.parametrize("state", ["waiting", "sent", "unknown", "settled"])
def test_cannot_take_work_already_handed_off(tmp_path, state):
    with Book(tmp_path, OPTIONAL) as q:
        assert q.reserve((2,), POOL, 100) == (2,)
        if state != "waiting":
            ticket = need(q.claim(2, POOL, 100))
            if state == "unknown":
                assert q.lost(ticket, 100)
            if state == "settled":
                assert q.settle(Reading(ticket, 5, 2), 100)
        accepted = q.reserve((11,), (limits(2, 12),), 101)
        assert accepted == ((11,) if state == "waiting" else ())
        assert row(q, 2).status == ("released" if state == "waiting" else state)
        assert row(q, 11).status == ("reserved" if state == "waiting" else "refused")


@pytest.mark.parametrize("scope", ["plan", "host", "account", "workspace", "revision"])
def test_no_other_scope_or_plan(tmp_path, scope):
    s = OPTIONAL
    p = TIGHT
    if scope == "plan":
        s = edit(s, 11, plan=2)
    else:
        target = replace(p.active, **{scope: 2})
        assert p.directory is not None
        s = change(s, 11, scope=target)
        p = replace(
            p,
            active=target,
            consent=target,
            directory=replace(p.directory, scope=target),
            checks=tuple(replace(c, scope=target) for c in p.checks),
        )
    with Book(tmp_path, s) as q:
        q.reserve(FIRST, (BASE,), 100)
        assert not q.reserve((11,), (p,), 101)
        assert row(q, 11).reason == "cap"
        assert all(row(q, n).status == "reserved" for n in FIRST)


def blocked_profiles():
    variants = probes(TIGHT)
    variants.update(
        catalogue=replace(TIGHT, directory=listed(ONE)),
        revision=replace(
            TIGHT,
            checks=tuple(
                replace(c, candidate=replace(c.candidate, version="R2")) for c in TIGHT.checks
            ),
        ),
        ability=replace(
            TIGHT, checks=tuple(replace(c, roles=c.roles - {"director"}) for c in TIGHT.checks)
        ),
        ready_until=replace(TIGHT, until=101),
        login=alter(TIGHT, logged_in=False),
    )
    return variants


@pytest.mark.parametrize("label", list(blocked_profiles()))
def test_no_replacement_if_the_critical_role_cannot_run(tmp_path, label):
    with Book(tmp_path, OPTIONAL) as q:
        q.reserve(FIRST, POOL, 100)
        assert not q.reserve((11,), (blocked_profiles()[label],), 101)
        assert all(row(q, n).status == "reserved" for n in FIRST)
        assert q.usage("openai", 101).waiting == 7


def test_generic_reviewer_cannot_claim_the_holdings_role(tmp_path):
    with Book(tmp_path, OPTIONAL) as q:
        q.reserve(FIRST, POOL, 100)
        assert not q.reserve((13,), (replace(TIGHT, checks=BASE.checks),), 101)
        assert q.usage("openai", 101).held == 7


def test_same_class_later_due_then_larger_id_gives_way_first(tmp_path):
    base = OPTIONAL[0]

    def more(n, due):
        return replace(base, term=n, topic=n, job=replace(base.job, number=n, due=due))

    s = OPTIONAL + (more(21, 522), more(22, 522), more(23, 521))
    with Book(tmp_path, s) as q:
        q.reserve((23, 21, 22, 1), POOL, 100)
        assert q.reserve((11,), (limits(5, 5),), 101) == (11,)
        assert row(q, 22).reason == "priority_11"
        assert all(row(q, n).status == "reserved" for n in (23, 21, 1))


def test_rollback_after_releasing_old_work(tmp_path):
    with Book(tmp_path, OPTIONAL) as q:
        q.reserve(FIRST, POOL, 100)
        before = q.entries()
        q._db.execute("""CREATE TEMP TRIGGER fail_new BEFORE INSERT ON calls
           WHEN NEW.number=13 BEGIN SELECT RAISE(ABORT,'fixture'); END""")
        with pytest.raises(sqlite3.IntegrityError, match="fixture"):
            q.reserve((11, 13), (TIGHT,), 101)
        assert q.entries() == before
    with Book(tmp_path, OPTIONAL) as q:
        assert q.reserve((11, 13), (TIGHT,), 101) == (11, 13)
        assert q.usage("openai", 101).held == 7


def competing(folder: Path, mode: str, barrier):
    with Book(folder, OPTIONAL) as q:
        barrier.wait(timeout=20)
        pool = (limits(2, 2),)
        if mode == "claim":
            q.claim(2, pool, 101)
        else:
            q.reserve((int(mode),), pool, 101)


@pytest.mark.parametrize("rival", ["claim", "13", "11"])
def test_two_processes_cannot_use_the_same_old_hold_twice(tmp_path, rival):
    with Book(tmp_path, OPTIONAL) as q:
        q.reserve((2,), POOL, 100)
    ctx = get_context("spawn")
    barrier = ctx.Barrier(2)
    workers = [ctx.Process(target=competing, args=(tmp_path, k, barrier)) for k in ("11", rival)]
    try:
        for child in workers:
            child.start()
        for child in workers:
            child.join(32)
            assert child.exitcode == 0
    finally:
        for child in workers:
            if child.is_alive():
                child.terminate()
                child.join(10)
    with Book(tmp_path, OPTIONAL) as q:
        live = [e for e in q.entries() if e.status in ("reserved", "sent")]
        assert len(live) == 1
        assert live[0].number in (11, 2 if rival == "claim" else int(rival))
        assert q.usage("openai", 102).held == live[0].reserved <= 2
        if live[0].number != 2:
            assert row(q, 2).reason == f"priority_{live[0].number}"
