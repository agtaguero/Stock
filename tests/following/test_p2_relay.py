import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
from threading import Barrier

import pytest

from services.following.p2_envelopes import Invalid, Reply
from services.following.p2_queue import Message, Watch
from services.following.p2_relay import RelayQueue, WatchRelay
from tests.performance.p2_transport import OUTPUT, report, required
from tests.performance.p2_wire import dsn, phone_proof, round_trip

ORDER = Message.BUY_ORDER


def t(n):
    return ORDER.start + timedelta(seconds=n)


def start(folder):
    with RelayQueue(folder) as q:
        q.follow("phone", True, t(-5))
        q.follow("email", True, t(-5))
        assert q.publish(ORDER, t(0))
        phone = required(q.handoff(ORDER, "phone", t(1)))
        mail = required(q.handoff(ORDER, "email", t(2)))
        return phone, mail


def test_wire_archive():
    data = report()
    assert data == json.loads(OUTPUT.read_text(encoding="utf-8"))
    assert data["version"] == "B-RELAY/1"
    ev = data["events"]
    assert (ev["M9.1"]["first"], ev["M9.1"]["plus60"], ev["M9.1"]["beforePrint"]) == (10, 70, True)
    assert (ev["M10.1"]["first"], ev["M10.1"]["plus60"], ev["M10.1"]["beforePrint"]) == (
        40,
        100,
        False,
    )
    entries = [r for e in ev.values() for r in e["entries"]]
    assert len(entries) == 14
    assert sum(r["state"] == "confirmed" for r in entries) == 10
    assert sum(r["state"] == "unknown" for r in entries) == 3
    assert sum(r["state"] == "failed" for r in entries) == 1
    for key in ("M9.3", "M10.3", "W19.2"):
        (receipt,) = ev[key]["entries"]
        assert receipt["channel"] == "email"
    assert all(
        set(row) == {"channel", "attempt", "state", "sent", "accepted", "delivered", "known"}
        for row in entries
    )


def test_acceptance_persists_but_cannot_start_delay(tmp_path):
    phone, mail = start(tmp_path)
    mobile, relay = round_trip(phone), round_trip(mail)
    with RelayQueue(tmp_path) as q:
        assert q.observe(mobile, t(3))
        assert not q.observe(mobile, t(4))
        assert q.observe(relay, t(4))
        assert q.receipts(ORDER) == (None, None)
    with RelayQueue(tmp_path) as q:
        assert set(q.pending()) == {phone, mail}
        assert not q.handoff(ORDER, "phone", t(5), retry_of=phone)
        assert not q.handoff(ORDER, "email", t(6), retry_of=mail)
        with pytest.raises(Invalid):
            q.record(phone, "confirmed", t(10), delivered=t(10))
        with pytest.raises(Invalid):
            q.receive(phone, dsn(mail, t(10)), t(11))
        with pytest.raises(ValueError):
            q.receive(phone, phone_proof(phone, t(0)), t(11))
        assert q.receive(phone, phone_proof(phone, t(10)), t(20))
        assert q.receipts(ORDER, known_by=t(19)) == (None, None)
        assert q.receipts(ORDER, known_by=t(20)) == (10, None)
        assert not q.receive(phone, phone_proof(phone, t(10)), t(21))
        with pytest.raises(ValueError):
            q.receive(phone, phone_proof(phone, t(11)), t(21))
        assert not q.observe(mobile, t(21))
        assert q.receive(mail, dsn(mail, t(40)), t(41))
        assert not q.pending()
        assert q.receipts(ORDER, known_by=t(40)) == (10, None)
        assert q.receipts(ORDER) == (10, 40)
        assert not q.observe(relay, t(42))
    raw = (tmp_path / RelayQueue._name).read_bytes()
    for field in (b"@stock.invalid", b"Content-Type", b"Original-Envelope-Id", "观潮".encode()):
        assert field not in raw


def test_lost_replies_stay_unknown_and_never_auto_retry(tmp_path):
    phone, mail = start(tmp_path)
    with RelayQueue(tmp_path) as q:
        for ticket, proof in ((phone, phone_proof), (mail, dsn)):
            assert not q.observe(round_trip(ticket, "disconnect"), t(3))
            with pytest.raises(Invalid):
                q.receive(ticket, proof(ticket, t(40)), t(40))
    with RelayQueue(tmp_path) as q:
        assert q.pending() == [phone, mail]
        for item in q.pending():
            assert not q.handoff(ORDER, item.channel, t(45), retry_of=item)
        assert q.receipts(ORDER) == (None, None)


def test_rejection_does_not_change_other_channel_or_grant_a_second_retry(tmp_path):
    phone, first = start(tmp_path)
    with RelayQueue(tmp_path) as q:
        assert q.observe(round_trip(phone), t(3))
        assert q.observe(round_trip(first, "temporary"), t(4))
        assert not q.observe(round_trip(first, "temporary"), t(5))
        retry = required(q.handoff(ORDER, "email", t(6), retry_of=first))
        assert not q.handoff(ORDER, "email", t(7), retry_of=first)
        assert q.observe(round_trip(retry), t(8))
        with pytest.raises(Invalid):
            q.receive(retry, dsn(first, t(40)), t(41))
        with pytest.raises(Invalid):
            q.observe(Reply(retry, "failed"), t(41))
        with pytest.raises(Invalid):
            q.observe(Reply(first, "accepted"), t(41))
        assert q.receive(retry, dsn(retry, t(40)), t(41))
        assert q.receipts(ORDER) == (None, 40)
        assert q.pending() == [phone]


def test_deduplicated_concurrent_accept_and_receipt(tmp_path):
    p, _ = start(tmp_path)
    r = round_trip(p)
    proof = phone_proof(p, t(10))
    barrier = Barrier(2)

    def register(receipt):
        with RelayQueue(tmp_path) as q:
            barrier.wait(timeout=10)
            return q.receive(p, proof, t(12)) if receipt else q.observe(r, t(4))

    with ThreadPoolExecutor(max_workers=2) as executor:
        for receipt in (False, True):
            assert sorted(executor.map(register, [receipt] * 2)) == [False, True]
    with RelayQueue(tmp_path) as q:
        assert q.receipts(ORDER) == (10, None)


def test_duplicate_relay_id_rolls_back_both_changes(tmp_path):
    first, _ = start(tmp_path)
    close = Message.BUY_CLOSE
    with RelayQueue(tmp_path) as q:
        old = round_trip(first)
        assert q.observe(old, t(3))
        assert q.publish(close, close.start)
        p = required(q.handoff(close, "phone", close.start))
        new = round_trip(p)
        with pytest.raises(Invalid):
            q.observe(replace(new, provider_id=old.provider_id), close.start)
        row = next(r for r in q.history(close) if r["channel"] == "phone")
        assert row["accepted"] is None and row["state"] == "unknown"
        assert q.observe(new, close.start)
        assert not q.observe(new, close.start)


def test_restore_revocation_and_late_receipts_never_authorize_sending(tmp_path):
    p, mail = start(tmp_path)
    response = round_trip(p)
    dest = tmp_path / "copy"
    dest.mkdir()
    with RelayQueue(tmp_path) as q:
        assert q.observe(response, t(3))
        assert q.observe(round_trip(mail, "temporary"), t(3))
        q.restore(dest)
        q.follow("email", False, t(4))
        q.follow("email", True, t(5))
        assert not q.handoff(ORDER, "email", t(6), retry_of=mail)
        assert q.receive(p, phone_proof(p, t(10)), t(1700))
        assert q.receipts(ORDER, known_by=t(1500)) == (None, None)
        assert q.receipts(ORDER) == (10, None)
        assert not q.handoff(ORDER, "phone", t(1701))
    with RelayQueue(dest) as q:
        with pytest.raises(Invalid):
            q.receive(p, phone_proof(p, t(10)), t(10))
        with pytest.raises(Invalid):
            q.observe(response, t(11))
        assert not q.pending()
        assert q.receipts(ORDER) == (None, None)


def test_independent_catalogs_do_not_share_delivery_keys_or_permissions(tmp_path):
    phone, _ = start(tmp_path)
    with WatchRelay(tmp_path) as w:
        w.configure("email", t(4), team=False, retained=True)
        with pytest.raises(Invalid):
            w.observe(round_trip(phone), t(5))
        assert w.publish(Watch.RISK, Watch.RISK.start)
        mail = required(w.handoff(Watch.RISK, "email", Watch.RISK.start))
        assert w.observe(round_trip(mail), Watch.RISK.start)
        w.stop_all(Watch.EXIT.start)
        w.publish(Watch.EXIT, Watch.EXIT.start)
        assert not w.handoff(Watch.EXIT, "email", Watch.EXIT.start)
    with RelayQueue(tmp_path) as q:
        with pytest.raises(Invalid):
            q.receive(mail, dsn(mail, Watch.EXIT.start), Watch.EXIT.start)
        assert q.receipts(ORDER) == (None, None)
