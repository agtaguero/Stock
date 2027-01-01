"""From local HTTP and SMTP evidence to the paper ledger, including a restart."""

from datetime import timedelta

import pytest

from services.following.delay import Confirmation, confirmed_starts
from services.following.p2_queue import Message
from services.following.p2_relay import RelayQueue
from services.simulation.p2_month import Ledger
from tests.performance.p2_transport import required
from tests.performance.p2_wire import dsn, phone_proof, round_trip
from tests.performance.print_receipts import audit


def test_every_registered_pair_both_days_and_all_waits():
    assert audit() == {"cases": 810}


@pytest.mark.parametrize(("delivered", "known"), [(-1, 0), (1, 0), (0, False), (True, 3), (1, 2.5)])
def test_no_implicit_evidence(delivered, known):
    with pytest.raises(ValueError):
        Confirmation(delivered, known)


def test_do_not_borrow_other_proof_or_decide_once_for_all_delays():
    phone, mail = Confirmation(10, 120), Confirmation(40, 41)
    starts = confirmed_starts(phone, mail)
    assert [s.start_s for s in starts] == [0, 100, 310, 910, 1810]
    assert confirmed_starts(None, None)[1].start_s is None


@pytest.mark.parametrize("wait", [0, True, 5.0, 31])
def test_invalid_wait(wait):
    with pytest.raises(ValueError):
        Confirmation(10, 120).ready(wait)


@pytest.mark.parametrize(
    ("known", "backup", "expected", "filled"),
    [
        (74, False, 74, 1000),
        (75, False, 75, 0),
        (76, False, None, 0),
        (74, True, 73, 1000),
        (75, True, 73, 1000),
        (76, True, 73, 1000),
    ],
)
def test_local_relays_to_ledger_then_correction(tmp_path, known, backup, expected, filled):
    event, close, change = Message.BUY_ORDER, Message.BUY_CLOSE, Message.BUY_CORRECTION

    def t(sec):
        return event.start + timedelta(seconds=sec)

    with RelayQueue(tmp_path) as q, Ledger(tmp_path) as book:
        for day in range(1, 9):
            book.step(day, "mark", q)
        q.follow("phone", True, t(-1))
        q.follow("email", True, t(-1))
        assert q.publish(event, t(0))
        phone = required(q.handoff(event, "phone", t(1)))
        first = required(q.handoff(event, "email", t(1)))
        assert q.observe(round_trip(phone), t(2))
        assert q.observe(round_trip(first, "temporary"), t(3))
        second = required(q.handoff(event, "email", t(4), retry_of=first))
        assert q.observe(round_trip(second), t(5))
        assert q.confirmations(event) == (None, None)
        if backup:
            assert q.receive(second, dsn(second, t(13)), t(40))
        if known <= 75:
            assert q.receive(phone, phone_proof(phone, t(10)), t(known))
        point = book.step(9, "print", q)
        row = point["accounts"][1]
        assert (row["startSeconds"], row["filled"]) == (expected, filled)
        if expected == 75:
            assert row["status"] == "not_after_activation" and row["frozenFen"] == 1000510
        if known == 76:
            assert q.receive(phone, phone_proof(phone, t(10)), t(known))
        if not backup:
            assert q.receive(second, dsn(second, t(13)), t(90))
        assert not q.receive(phone, phone_proof(phone, t(10)), t(91))
    with RelayQueue(tmp_path) as q, Ledger(tmp_path) as book:
        assert q.confirmations(event, known_by=t(75)) == (
            Confirmation(10, known) if known <= 75 else None,
            Confirmation(13, 40) if backup else None,
        )
        assert q.receipts(event) == (10, 13)
        assert book.step(9, "print", q) == point
        end = book.step(9, "release", q)
        final = end["accounts"][1]
        assert (final["startSeconds"], final["filled"], final["frozenFen"]) == (expected, filled, 0)
        assert q.publish(close, t(1500))
        c = required(q.handoff(close, "email", t(1501)))
        assert q.observe(round_trip(c), t(1502))
        assert q.receive(c, dsn(c, t(1510)), t(1559))
        assert q.publish(change, t(1560))
        assert q.handoff(change, "phone", t(1560)) is None
        correction = required(q.handoff(change, "email", t(1561)))
        assert q.observe(round_trip(correction), t(1562))
        assert q.receive(correction, dsn(correction, t(1570)), t(1571))
        for other in (close, change):
            with pytest.raises(ValueError):
                q.confirmations(other)
        assert book.step(9, "release", q) == end
        assert book.step(9, "print", q) == point
