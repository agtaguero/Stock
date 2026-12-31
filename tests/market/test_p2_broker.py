from dataclasses import fields, replace
from datetime import datetime, timedelta

import pytest

from services.market.instruments import SHANGHAI
from services.market.p2_broker import Broker, Counts, Reader, Seat, Tier, Work
from services.market.p2_collection import Delivery
from tests.performance.p2_broker import interrupt


def at(seconds: int = 0):
    return datetime(2026, 12, 29, 10, tzinfo=SHANGHAI) + timedelta(seconds=seconds)


def launch(store: Broker):
    all_readers = {s: store.subscribe(s, Tier.SHARED, at(), at(180)) for s in Seat}
    lease = store.acquire(at())
    assert lease
    return all_readers, lease


def test_commit_or_nothing_across_forced_exit_during_dispatch_and_publish(tmp_path):
    with Broker(tmp_path) as b:
        readers, lease = launch(b)
    interrupt(tmp_path, at(), lease, before_commit=True)
    with Broker(tmp_path) as b:
        assert b.counts(at()) == Counts(6, 0, 0, 0)
        (work,) = b.dispatch(lease, at())
    interrupt(tmp_path, at(1), lease, work, before_commit=True)
    with Broker(tmp_path) as b:
        assert b.counts(at(1)) == Counts(6, 1, 0, 0)
        assert all(not b.history(r, at(1)) for r in readers.values())
        assert not b.dispatch(lease, at(1))
    interrupt(tmp_path, at(2), lease, work)
    with Broker(tmp_path) as b:
        assert not b.publish(lease, work, at(2))
        assert b.counts(at(2)) == Counts(6, 0, 1, 0)
        assert all(len(b.history(r, at(2))) == 1 for r in readers.values())
        assert [f.name for f in fields(Delivery)] == ["feed", "cycle", "price_fen"]


def test_two_publishers_lose_reservation_reply_takeover_skips_same_slot(tmp_path):
    with Broker(tmp_path) as b:
        readers, lease = launch(b)
        b.close_windows(at(), background=True)
    interrupt(tmp_path, at(5), lease)
    with Broker(tmp_path) as b:
        assert b.counts(at(6)) == Counts(4, 1, 0, 0)
        assert not b.acquire(at(7))
        assert not b.acquire(at(7), replace(lease, key="stale"))
        owner = b.acquire(at(7), lease)
        assert owner and owner.generation == lease.generation + 1
        assert b.counts(at(7)) == Counts(4, 0, 0, 1)
        assert not b.dispatch(owner, at(7))
        assert not b.renew(lease, at(8))
        assert not b.dispatch(lease, at(10))
        (next_work,) = b.dispatch(owner, at(10))
        assert not b.publish(lease, next_work, at(10))
        assert b.publish(owner, next_work, at(10))
        for s, r in readers.items():
            assert len(b.history(r, at(10))) == int(s not in (Seat.WINDOW1, Seat.WINDOW2))


def test_expiry_takeover_clock_and_request_scope(tmp_path):
    with Broker(tmp_path) as a, Broker(tmp_path) as b:
        readers, lease = launch(a)
        (old,) = a.dispatch(lease, at())
        owner = b.acquire(at(), lease)
        assert owner
        assert not a.publish(lease, old, at())
        assert not b.publish(owner, old, at())
        assert not a.dispatch(owner, at(4))
        (ignored,) = b.dispatch(owner, at(5))
        assert not b.publish(owner, ignored, at(10))
        (late,) = a.dispatch(owner, at(10))
        assert not b.renew(owner, at(12))
        assert not a.publish(owner, late, at(12))
        assert not b.acquire(at(12), owner)
        current = b.acquire(at(12))
        assert current and not b.dispatch(current, at(12))
        with pytest.raises(ValueError):
            a.publish(owner, late, at(11))
        assert a.counts(at(12)) == Counts(6, 0, 0, 3)
        assert all(not a.history(r, at(12)) for r in readers.values())


def test_private_products_regrant_during_flight_and_permission_expiry(tmp_path):
    with Broker(tmp_path) as b:
        readers, leader = launch(b)
        a = b.subscribe(Seat.A, Tier.PRIVATE, at(), at(5))
        b1 = b.subscribe(Seat.B, Tier.PRIVATE, at(), at(10))
        c = b.subscribe(Seat.C, Tier.SECOND, at(), at(4))
        with pytest.raises(PermissionError):
            b.subscribe(Seat.TOOL, Tier.SECOND, at(), at(12))
        with pytest.raises(ValueError):
            b.subscribe(Seat.B, Tier.PRIVATE, at(), at(50))
        assert b.subscribe(Seat.B, Tier.PRIVATE, at(), at(10)) == b1
        tasks = b.dispatch(leader, at())
        assert len(tasks) == 4
        assert b.unsubscribe(b1, at(1))
        assert not b.unsubscribe(b1, at(1))
        b2 = b.subscribe(Seat.B, Tier.PRIVATE, at(1), at(10))
        assert b2 != b1
        assert not b.dispatch(leader, at(1))
        assert sum(b.publish(leader, w, at(2)) for w in tasks) == 3
        assert b.counts(at(2)) == Counts(9, 0, 3, 1)
        assert b.history(a, at(2))[0].feed.private
        assert b.history(c, at(2))[0].feed.permit == "permit-2"
        assert b.history(readers[Seat.B], at(2))[0].feed.permit == "permit-1"
        assert not b.history(b1, at(2)) and not b.history(b2, at(2))
        assert not b.history(c, at(4))
        assert not b.history(a, at(5))
        shared, private = b.dispatch(leader, at(5))
        assert b.publish(leader, shared, at(5))
        assert b.publish(leader, private, at(5))
        assert len(b.history(b2, at(5))) == 1 and not b.history(b1, at(5))
        assert not b.history(b2, at(10))


def test_last_pending_target_revoked_or_expired_cannot_be_restored(tmp_path):
    with Broker(tmp_path) as b:
        r = b.subscribe(Seat.B, Tier.SHARED, at(), at(2))
        lease = b.acquire(at())
        assert lease
        (work,) = b.dispatch(lease, at())
        assert b.counts(at(2)) == Counts(0, 0, 0, 1)
        r2 = b.subscribe(Seat.B, Tier.SHARED, at(2), at(15))
        assert r2 != r and not b.dispatch(lease, at(3))
        assert not b.publish(lease, work, at(3))
        (second,) = b.dispatch(lease, at(5))
        assert b.unsubscribe(r2, at(5))
        assert b.counts(at(5)) == Counts(0, 0, 0, 2)
        assert not b.publish(lease, second, at(5))


def test_restore_clean_shutdown_and_cycle_bound(tmp_path):
    copy = tmp_path / "copy"
    copy.mkdir()
    with Broker(tmp_path) as b:
        readers, lease = launch(b)
        r = readers[Seat.A]
        for n in range(0, 70, 5):
            assert b.renew(lease, at(n))
            (w,) = b.dispatch(lease, at(n))
            assert b.publish(lease, w, at(n))
        assert len(b.history(r, at(65))) == 12
        assert not b.history(Reader("invalid"), at(65))
        assert not b.publish(lease, Work("invalid"), at(65))
        (todo,) = b.dispatch(lease, at(70))
        b.restore(copy)
        assert b.publish(lease, todo, at(70))
        b.close_windows(at(71), background=False)
        assert b.counts(at(71)) == Counts(0, 0, 12, 0)
        assert not b.dispatch(lease, at(75))
        assert not b.renew(lease, at(75))
    with Broker(copy) as b:
        assert b.counts(at(70)) == Counts(0, 0, 11, 1)
        assert not b.history(r, at(70))
        assert not b.publish(lease, todo, at(70))
        owner = b.acquire(at(70))
        assert owner and not b.dispatch(owner, at(75))
        assert not b.renew(lease, at(75))
        assert not b.unsubscribe(r, at(75))
        assert not b._db.execute("PRAGMA foreign_key_check").fetchall()
