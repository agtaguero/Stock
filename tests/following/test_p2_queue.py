import sqlite3
from contextlib import closing
from dataclasses import replace
from datetime import UTC, timedelta

import pytest

from services.following.p2_queue import CHANNELS, Message, Queue
from services.foundation.rehearsal import second
from tests.performance.p2_dispatch import interrupt

OPEN = Message.BUY_ORDER
CLOSE = Message.BUY_CLOSE
UPDATE = Message.BUY_CORRECTION


def rel(seconds):
    return OPEN.start + timedelta(seconds=seconds)


def subscribed(path):
    with Queue(path) as q:
        for channel in CHANNELS:
            q.follow(channel, True, rel(-1))
        assert q.publish(OPEN, rel(0))


def test_two_processes_claim_once_crash_and_recover_from_unresolved(tmp_path):
    subscribed(tmp_path)
    interrupt(tmp_path, rel(1))
    with Queue(tmp_path) as q:
        assert not q.publish(OPEN, rel(2))
        (old,) = q.pending()
        assert [r["state"] for r in q.history(OPEN)] == ["queued", "unknown"]
        assert q.receipts(OPEN) == (None, None)
        assert not q.handoff(OPEN, "phone", rel(3))
        assert not q.handoff(OPEN, "phone", rel(3), retry_of=old)
        assert q.record(old, "accepted", rel(4))
        assert not q.record(old, "accepted", rel(5))
        assert q.receipts(OPEN) == (None, None)
        assert not q.handoff(OPEN, "phone", rel(6), retry_of=old)
    with Queue(tmp_path) as q:
        assert q.pending() == [old]
        assert q.record(old, "confirmed", rel(11), delivered=rel(10))
        assert not q.record(old, "confirmed", rel(12), delivered=rel(10))
        assert not q.record(old, "accepted", rel(12))
        assert not q.pending()
        assert q.receipts(OPEN) == (10, None)
        assert not q.handoff(OPEN, "phone", rel(12))
        assert not q.handoff(OPEN, "phone", rel(12), retry_of=old)
        assert q.handoff(OPEN, "email", rel(12))


def test_retry_button_bound_to_the_failed_attempt_and_channel(tmp_path):
    subscribed(tmp_path)
    with Queue(tmp_path) as q:
        first = q.handoff(OPEN, "email", rel(0))
        assert q.record(first, "failed", rel(1))
        with pytest.raises(ValueError):
            q.handoff(OPEN, "phone", rel(1), retry_of=first)
        assert not q.handoff(OPEN, "email", rel(2))
        second_try = q.handoff(OPEN, "email", rel(3), retry_of=first)
        assert not q.handoff(OPEN, "email", rel(3), retry_of=first)
        assert q.record(second_try, "failed", rel(4))
    with Queue(tmp_path) as q:
        assert not q.handoff(OPEN, "email", rel(5), retry_of=first)
        third = q.handoff(OPEN, "email", rel(5), retry_of=second_try)
        assert q.record(third, "failed", rel(6))
        assert not q.handoff(OPEN, "email", rel(7), retry_of=third)
        assert [r["number"] for r in q.history(OPEN)] == [1, 2, 3, None]
        assert q.handoff(OPEN, "phone", rel(7)).attempt == 1


def test_restore_is_disarmed_and_cannot_resolve_source_tickets(tmp_path):
    subscribed(tmp_path)
    dest = tmp_path / "copy"
    dest.mkdir()
    with Queue(tmp_path) as q:
        phone = q.handoff(OPEN, "phone", rel(1))
        q.restore(dest)
        with pytest.raises(FileExistsError):
            q.restore(dest)
        assert q.handoff(OPEN, "email", rel(2))
    with Queue(dest) as q:
        assert not q.pending()
        assert all(r["blocked"] == "revoked" for r in q.history(OPEN))
        assert not q.handoff(OPEN, "email", rel(3))
        with pytest.raises(ValueError):
            q.record(phone, "failed", rel(4))
        assert q.publish(CLOSE, CLOSE.start)
        assert not q.history(CLOSE)
        q.follow("phone", True, CLOSE.start)
        assert not q.publish(CLOSE, CLOSE.start)
        assert not q.handoff(CLOSE, "phone", CLOSE.start)
        assert q.publish(Message.SELL_ORDER, Message.SELL_ORDER.start)
        assert q.handoff(Message.SELL_ORDER, "phone", Message.SELL_ORDER.start)
        assert not q.handoff(Message.SELL_ORDER, "email", Message.SELL_ORDER.start)


@pytest.mark.parametrize("when", [0, 1, 1499, 1500, 1501])
def test_no_backfill_for_new_or_same_second_subscribers(tmp_path, when):
    with Queue(tmp_path) as q:
        q.follow("phone", True, rel(when))
        q.publish(OPEN, rel(when))
        assert not q.history(OPEN)
        assert not q.handoff(OPEN, "phone", rel(when))


def test_disconnect_reconnect_only_syncs_final_state(tmp_path):
    with Queue(tmp_path) as q:
        q.follow("email", True, rel(-1))
        assert q.publish(CLOSE, rel(1502))
        assert not q.publish(OPEN, rel(1502))
        assert not q.handoff(OPEN, "email", rel(1503))
        assert not q.history(OPEN)
        assert q.handoff(CLOSE, "email", rel(1503))
        with pytest.raises(ValueError, match="倒退"):
            q.handoff(OPEN, "email", rel(0))


@pytest.mark.parametrize("expire", [False, True])
def test_expiry_or_revoke_blocks_retries_without_rewriting_late_evidence(tmp_path, expire):
    subscribed(tmp_path)
    with Queue(tmp_path) as q:
        phone = q.handoff(OPEN, "phone", rel(1))
        email = q.handoff(OPEN, "email", rel(1))
        assert q.record(email, "failed", rel(2))
        if not expire:
            for channel in CHANNELS:
                q.follow(channel, False, rel(3))
            for channel in CHANNELS:
                q.follow(channel, True, rel(4))
        when = 1500 if expire else 5
        assert not q.handoff(OPEN, "email", rel(when), retry_of=email)
        assert q.record(phone, "confirmed", rel(7200), delivered=rel(10))
        assert q.receipts(OPEN, known_by=rel(7199)) == (None, None)
        assert q.receipts(OPEN, known_by=rel(7200)) == (10, None)
        assert q.receipts(OPEN) == (10, None)
        row = q.history(OPEN)[1]
        assert row["blocked"] == ("expired" if expire else "revoked")
        assert row["observed"] - row["received"] == 7190
        assert not q.handoff(OPEN, "phone", rel(7200))


@pytest.mark.parametrize("rejoin", [False, True])
def test_only_confirmed_parent_and_unchanged_subscription_get_correction(tmp_path, rejoin):
    subscribed(tmp_path)
    with Queue(tmp_path) as q:
        assert q.publish(CLOSE, CLOSE.start)
        phone = q.handoff(CLOSE, "phone", rel(1500))
        email = q.handoff(CLOSE, "email", rel(1500))
        assert q.record(phone, "confirmed", rel(1510), delivered=rel(1510))
        assert q.record(email, "accepted", rel(1520))
        if rejoin:
            q.follow("phone", False, rel(1521))
            q.follow("phone", True, rel(1522))
        assert q.publish(UPDATE, UPDATE.start)
        assert bool(q.handoff(UPDATE, "phone", UPDATE.start)) == (not rejoin)
        assert not q.handoff(UPDATE, "email", UPDATE.start)
        assert q.record(email, "confirmed", rel(1570), delivered=rel(1540))
        assert not q.publish(UPDATE, rel(1571))
        assert not q.handoff(UPDATE, "email", rel(1571))
        assert q.receipts(OPEN) == (None, None)
        with pytest.raises(ValueError):
            q.receipts(CLOSE)
        assert q.history(CLOSE)[0]["blocked"] == "superseded"


def test_untrusted_input_cannot_write_a_receipt(tmp_path):
    subscribed(tmp_path)
    with Queue(tmp_path) as q:
        ticket = q.handoff(OPEN, "phone", rel(2))
        for bad in (
            replace(ticket, scope="different"),
            replace(ticket, attempt=True),
            replace(ticket, attempt=2),
            replace(ticket, channel="email"),
        ):
            with pytest.raises(ValueError):
                q.record(bad, "failed", rel(5))
        for instant in [rel(1), rel(4), None]:
            with pytest.raises(ValueError):
                q.record(ticket, "confirmed", rel(3), delivered=instant)
        with pytest.raises(ValueError):
            q.record(ticket, "failed", rel(3), delivered=rel(2))
        with pytest.raises(ValueError):
            q.publish(UPDATE, rel(3))
        with pytest.raises(ValueError):
            q.publish("M9.1", rel(3))
        with pytest.raises(ValueError):
            q.handoff(OPEN, "external", rel(3))
        with pytest.raises(ValueError):
            q.follow("phone", 1, rel(3))
        assert q.record(ticket, "confirmed", rel(3), delivered=rel(3))
        with pytest.raises(ValueError):
            q.record(ticket, "failed", rel(4))
        with pytest.raises(ValueError):
            q.record(ticket, "confirmed", rel(4), delivered=rel(2))
        assert q.receipts(OPEN) == (3, None)


def test_empty_subscription_never_enables_retroactive_claims(tmp_path):
    with Queue(tmp_path) as q:
        assert q.publish(OPEN, rel(0))
        q.follow("phone", True, rel(1))
        assert not q.publish(OPEN, rel(1))
        assert not q.history(OPEN)


def test_clock_and_storage_isolation(tmp_path):
    assert second(rel(0)) == second(rel(0).astimezone(UTC))
    for instant in (rel(1).replace(tzinfo=None), rel(1).replace(microsecond=1)):
        with pytest.raises(ValueError):
            second(instant)
    unrelated = tmp_path / "unrelated"
    with closing(sqlite3.connect(unrelated)) as db:
        db.execute("CREATE TABLE mine(x TEXT)")
    data = unrelated.read_bytes()
    path = tmp_path / Queue._name
    path.symlink_to(unrelated)
    with pytest.raises(ValueError):
        Queue(tmp_path)
    path.unlink()
    unrelated.rename(path)
    with pytest.raises(ValueError):
        Queue(tmp_path)
    assert path.read_bytes() == data
