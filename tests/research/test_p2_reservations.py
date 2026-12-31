"""Synthetic reservation authority, shared ledgers, and interruption tests."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier

import pytest

from services.research.p2_reservations import SHORT, WEEK, Book, Reading
from services.research.pilot_cloud import Blocked
from services.research.policy import Quota
from tests.performance.p2_reservations import NUMBERS, OUT, POOL, ROSTER, exercise, need
from tests.performance.p2_routing import ONE, TWO, alter, listed, probes

PRIMARY = POOL[0]
TIGHT = (alter(PRIMARY, weekly=Quota(13, 8, 1)),)


def test_archived_reference_includes_actual_child_loss():
    out = exercise()
    assert out == json.loads(OUT.read_text())
    assert out["race"] == {"requested": 2, "accepted": 1, "held": 2, "refused": 1, "repeated": 0}
    assert out["shrink"]["admitted"] == [11, 4]
    assert out["shrink"]["released"] == [1, 2, 3, 5]
    events = out["interruption"]["events"]
    assert [e["queued"] for e in events] == [
        [11, 4, 5, 3, 2, 1],
        [5, 3, 2, 1],
        [3, 2, 1],
        [],
        [],
        [],
        [],
    ]
    assert [e["slots"] for e in events] == [0, 2, 2, 2, 2, 1, 0]
    assert [e["unknown"] for e in events] == [0, 0, 2, 4, 4, 2, 0]
    assert [e["weekly_spent"] for e in events] == [0, 0, 1, 1, 1, 2, 4]
    assert [e["short_spent"] for e in events] == [0, 0, 1, 1, 0, 0, 0]
    assert events[-1]["frozen"]
    assert out["independent"] == {
        "finished": [7, 8, 9, 10, 6],
        "deepseek": 3,
        "qwen": 2,
        "stopped": True,
    }
    assert out["crash"] == dict(held=2, unknown=2, released=2, retried=0, spent=1, remaining=0)
    assert out["realRequests"] == out["paidFen"] == out["adopted"] == 0


@pytest.mark.parametrize(("rule", "p"), list(probes(PRIMARY).items()))
def test_change_after_reservation_cannot_trigger_handoff(tmp_path, rule, p):
    with Book(tmp_path, ROSTER) as q:
        assert q.reserve((4,), POOL, 100) == (4,)
        assert q.claim(4, (p,), 101) is None
        (item,) = q.entries()
        assert (item.status, item.reason) == ("released", rule)
        assert q.usage("openai", 101).held == 0
        assert q.reserve((4,), POOL, 102) == ()
        assert q.claim(4, POOL, 102) is None


def test_approval_is_bound_to_exact_roster(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        q.reserve((4,), POOL, 100)
    step = ROSTER[3]
    changes = [
        replace(step, plan=2),
        replace(step, topic=19),
        replace(step, term=77),
        replace(step, ordinal=2),
        replace(step, event=2),
        replace(step, snapshot=8),
        replace(step, job=replace(step.job, role="A")),
        replace(step, job=replace(step.job, fields=frozenset({"symbol"}))),
        replace(step, job=replace(step.job, scope=replace(step.job.scope, workspace=2))),
        replace(step, job=replace(step.job, approved=(TWO, ONE))),
        replace(step, job=replace(step.job, units=1)),
    ]
    for edited in changes:
        with pytest.raises(Blocked):
            Book(tmp_path, (*ROSTER[:3], edited, *ROSTER[4:]))
    with Book(tmp_path, tuple(reversed(ROSTER))) as same:
        assert same.usage("openai", 100).held == 2


def test_only_one_origin_for_each_step(tmp_path):
    with pytest.raises(Blocked):
        Book(tmp_path, (*ROSTER, replace(ROSTER[0], term=2)))
    with pytest.raises(Blocked):
        Book(tmp_path, (*ROSTER, replace(ROSTER[0], job=replace(ROSTER[0].job, number=91))))
    with Book(tmp_path, ROSTER) as q:
        with pytest.raises(Blocked):
            q.reserve((1, True), POOL, 100)
        with pytest.raises(Blocked):
            q.reserve((1, 12), POOL, 100)
        with pytest.raises(Blocked):
            q.reserve((1,), (PRIMARY, PRIMARY), 100)
        assert q.entries() == ()
        assert q.reserve((4, 5, 11, 11, 4), TIGHT, 100) == (11, 4)
        assert q.reserve((5,), POOL, 101) == ()
        assert q.claim(5, POOL, 102) is None


def test_simultaneous_claim_and_receipt_are_exactly_once(tmp_path):
    with Book(tmp_path, ROSTER) as prime:
        prime.reserve((11,), POOL, 100)
    workers = 8
    sync = Barrier(workers, timeout=20)

    def claim(_):
        with Book(tmp_path, ROSTER) as q:
            sync.wait()
            return q.claim(11, POOL, 101)

    with ThreadPoolExecutor(workers) as pool:
        tickets = list(filter(None, pool.map(claim, range(workers))))
        assert len(tickets) == 1

        def post(_):
            with Book(tmp_path, ROSTER) as q:
                sync.wait()
                return q.settle(Reading(tickets[0], 10, 2), 102)

        assert sum(pool.map(post, range(workers))) == 1
    with Book(tmp_path, ROSTER) as q:
        used = q.usage("openai", 103)
        assert used.held == 0 and used.weekly_spent == 2 and used.slots == 0


def test_recovered_old_worker_cannot_claim_cancel_or_settle(tmp_path):
    with Book(tmp_path, ROSTER) as previous, Book(tmp_path, ROSTER) as current:
        assert previous.reserve((4, 5), POOL, 100) == (4, 5)
        ticket = need(previous.claim(4, POOL, 101))
        current.recover(102)
        with pytest.raises(Blocked):
            previous.claim(5, POOL, 102)
        with pytest.raises(Blocked):
            previous.stop(103)
        with pytest.raises(Blocked):
            previous.settle(Reading(ticket, 40, 2), 103)
        with pytest.raises(Blocked):
            previous.reserve((6,), POOL, 104)
        with pytest.raises(Blocked):
            previous.recover(104)
        assert current.settle(Reading(ticket, 40, 1), 103)
        assert not current.usage("openai", 104).frozen


def test_cap_counts_held_while_period_rolls_and_debit_is_attributed_to_original_window(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        assert q.reserve((4, 5), TIGHT, 100) == (4, 5)
        a = need(q.claim(4, TIGHT, 101))
        b = need(q.claim(5, TIGHT, 101))
        assert q.lost(a, 101) and not q.lost(a, 101)
        assert q.settle(Reading(b, 10, 2), 102)
        current = 2 * SHORT
        assert q.reserve((2,), TIGHT, current) == ()
        usage = q.usage("openai", current)
        assert usage.short_spent == 0 and usage.weekly_spent == 2
        assert usage.unknown == 2 and usage.slots == 1
        week = q.usage("openai", WEEK)
        assert week.held == 2 and week.weekly_spent == 0
        assert q.settle(Reading(a, 13, 2), WEEK + 1)
        end = q.usage("openai", WEEK + 2)
        assert end.held == end.weekly_spent == end.short_spent == end.slots == 0
        assert sum(e.actual or 0 for e in q.entries()) == 4
        with pytest.raises(ValueError):
            q.claim(4, POOL, 100)


def test_recovery_without_any_handoff_does_not_create_pending_use(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        q.reserve(NUMBERS, POOL, 100)
    with Book(tmp_path, ROSTER) as q:
        q.recover(101)
        assert all(e.status == "released" for e in q.entries())
        assert not any(q.usage(s, 102).held for s in ("openai", "deepseek", "qwen"))
        assert q.reserve(NUMBERS, POOL, 103) == ()


def test_stop_after_handoff_accounts_late_usage_but_does_not_resume(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        q.reserve((11, 4), POOL, 100)
        ticket = need(q.claim(11, POOL, 100))
        q.stop(102)
        assert q.claim(4, POOL, 102) is None
    with Book(tmp_path, ROSTER) as q:
        assert q.usage("openai", 103).unknown == 2
        assert q.settle(Reading(ticket, 17, 1), 104)
        assert not q.lost(ticket, 105)
        assert q.reserve((1, 6, 9), POOL, 105) == ()
        assert q.usage("qwen", 105).frozen
        assert q.usage("openai", 106).weekly_spent == 1


def test_overrun_stops_only_that_provider_and_keeps_true_amount(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        q.reserve((11, 4, 5, 6), POOL, 100)
        first = need(q.claim(11, POOL, 101))
        second = need(q.claim(4, POOL, 101))
        assert q.settle(Reading(first, 11, 3), 102)
        u = q.usage("openai", 103)
        assert (u.weekly_spent, u.unknown, u.waiting, u.frozen) == (3, 2, 0, True)
        assert q.claim(6, POOL, 104) is not None
        assert q.settle(Reading(second, 4, 0), 105)
        assert q.reserve((1,), POOL, 105) == ()
    with Book(tmp_path, ROSTER) as q:
        assert q.usage("openai", 106).frozen
        assert not q.usage("deepseek", 106).frozen


def test_unknown_or_same_model_job_cannot_borrow_a_receipt(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        q.reserve((4, 5, 2), POOL, 100)
        t = need(q.claim(4, POOL, 101))
        u = need(q.claim(5, POOL, 101))
        assert t.scope == u.scope and t.pin == u.pin
        for other in [
            replace(t, number=5),
            replace(t, operation=u.operation),
            replace(t, copy="other"),
            replace(t, pin=TWO),
            replace(t, scope=replace(t.scope, host=2)),
            replace(t, sent=102),
        ]:
            with pytest.raises(Blocked):
                q.settle(Reading(other, 17, 1), 102)
        assert q.usage("openai", 102).sent == 4
        assert q.settle(Reading(t, 17, 1), 102)
        assert not q.settle(Reading(t, 17, 1), 102)
        with pytest.raises(Blocked):
            q.settle(Reading(t, 17, 2), 103)
        with pytest.raises(Blocked):
            q.settle(Reading(t, 18, 1), 103)
        with pytest.raises(Blocked):
            q.settle(Reading(u, 17, 1), 103)
        assert q.settle(Reading(u, 18, 1), 103)
        assert q.usage("openai", 103).weekly_spent == 2
        with pytest.raises(Blocked):
            Reading(t, 19, True)


def test_alternative_is_not_substituted_at_handoff(tmp_path):
    with Book(tmp_path, ROSTER) as q:
        missing = replace(PRIMARY, directory=listed(TWO))
        assert q.reserve((1,), (missing,), 100) == (1,)
        assert q.entries()[0].reason == "alternative"
        assert q.claim(1, POOL, 101) is None
        assert q.entries()[0].reason == "changed"


def test_unclaimed_expiry_releases_without_touching_sent_or_unknown(tmp_path):
    changed = tuple(
        replace(s, job=replace(s.job, due=110)) if s.job.number in (4, 5) else s for s in ROSTER
    )
    with Book(tmp_path, changed) as q:
        assert q.reserve((4, 5), TIGHT, 100) == (4, 5)
        ticket = need(q.claim(4, TIGHT, 101))
        assert q.reserve((2,), TIGHT, 110) == (2,)
        assert {r.number: r.reason for r in q.entries()}[5] == "expired"
        assert q.usage("openai", 110).held == 4
        assert q.lost(ticket, 111)
        assert q.usage("openai", 112).unknown == 2


def test_copy_stays_paused_and_cannot_settle_original(tmp_path):
    dest = tmp_path / "copy"
    dest.mkdir()
    with Book(tmp_path, ROSTER) as q:
        q.reserve((4, 5), POOL, 100)
        t = need(q.claim(4, POOL, 101))
        q.restore(dest)
        with Book(dest, ROSTER) as restored:
            assert restored.usage("openai", 102).unknown == 2
            assert restored.usage("openai", 102).waiting == 0
            assert restored.reserve((6, 9), POOL, 102) == ()
            with pytest.raises(Blocked):
                restored.settle(Reading(t, 2, 1), 103)
        assert q.settle(Reading(t, 2, 1), 104)
        assert q.claim(5, POOL, 105) is not None
