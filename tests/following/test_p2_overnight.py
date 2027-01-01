"""Worker ownership, bounded grants and receipt identity for B-ROLL / 1."""

import json
import multiprocessing
import socket
from email import policy
from email.parser import BytesParser
from itertools import product

import pytest

from services.following.p2_background import Permit, RollRelay, Stopped
from services.following.p2_batches import BUY, GAP, SELL, RollMessage
from services.following.p2_envelopes import Invalid, encode
from services.following.p2_queue import CHANNELS, Handoff, Message, Watch
from tests.performance.p2_overnight import (
    INPUT,
    REPORT,
    TICK,
    activate,
    crash,
    inputs,
    run,
)
from tests.performance.p2_wire import dsn, phone_proof, round_trip

FIRST = RollMessage.BUY_ORDER
SECOND = RollMessage.SELL_ORDER
WINDOWS = (
    (0, 21),
    (51, 81),
    (90, 107),
    (135, 360),
    (GAP, GAP + 81),
    (GAP + 111, GAP + 361),
    (GAP + 361, GAP + 1500),
)
BREAKS = sorted({t + diff for pair in WINDOWS for t in pair for diff in (-1, 0, 1)})


def test_each_group_and_transport_reproduces_the_registration_without_external_io(monkeypatch):
    def blocked(*args, **kwargs):
        raise AssertionError("不允许外部连接")

    for method in ("listen", "bind", "connect", "connect_ex", "sendto"):
        monkeypatch.setattr(socket.socket, method, blocked)
    for method in ("create_connection", "getaddrinfo"):
        monkeypatch.setattr(socket, method, blocked)
    result = run()
    assert json.loads(INPUT.read_bytes()) == json.loads(json.dumps(inputs()))
    assert json.loads(REPORT.read_bytes()) == result
    assert len(result["wires"]) == 56 and len(result["groups"]) == 104
    assert sum(w["sent"] for w in result["wires"]) == 384
    assert sum(w["missing"] for w in result["wires"]) == 22
    assert result["carried"] == {"400": 448, "200": 64, "100": 64, "0": 5248}
    assert result["results"] == [
        dict(complete=112, partial=464, no_notice=3456, unknown=128, expired=1664),
        dict(
            complete=480,
            partial=8,
            insufficient_sellable=1144,
            no_notice=2688,
            unknown=96,
            expired=1408,
        ),
    ]


@pytest.mark.parametrize("instant", BREAKS)
def test_only_the_current_revision_can_be_handed_to_both_channels(tmp_path, instant):
    with RollRelay(tmp_path) as q:
        at = BUY + TICK * instant
        q.begin(BUY - 2 * TICK)
        activate(q, BUY - 2 * TICK, "both", subscribe=True)
        if instant >= GAP - 1:
            activate(q, SELL - TICK, "both")
        q.link(True, at)
        assert not any(q.handoff(m, c, at) for m, c in product(RollMessage, CHANNELS))
        assert q.reconcile(at)
        assert q.reconcile(at)
        each = list(product(RollMessage, CHANNELS))
        sent = [(m, c) for m, c in each if q.handoff(m, c, at)]
        assert sent == [
            (m, c)
            for m, (lo, hi) in zip(RollMessage, WINDOWS, strict=True)
            for c in CHANNELS
            if lo <= instant < hi
        ]
        assert not any(q.handoff(m, c, at) for m, c in each)


@pytest.mark.parametrize("point", range(8))
@pytest.mark.parametrize("channel", CHANNELS)
def test_second_day_process_loss_keeps_first_without_resending(tmp_path, point, channel):
    proc = multiprocessing.get_context("spawn").Process(
        target=crash, args=(tmp_path, channel, point)
    )
    proc.start()
    try:
        proc.join(25)
        assert proc.exitcode == 70 + point
    finally:
        if proc.is_alive():
            proc.terminate()
            proc.join(10)
    with RollRelay(tmp_path) as q:
        at = SELL + 50 * TICK
        rows = [r["state"] for r in q.history(SECOND) if r["channel"] == channel]
        assert rows == (
            []
            if not point
            else [["queued"], ["unknown"], ["accepted"], ["confirmed"]][(point - 1) // 2]
        )
        pending = {r.message for r in q.pending()}
        assert pending == ({FIRST, SECOND} if 3 <= point < 7 else {FIRST})
        with pytest.raises(Stopped):
            q.handoff(SECOND, channel, at)
        q.begin(at)
        q.link(True, at)
        assert q.reconcile(at)
        assert not q.handoff(SECOND, channel, at)
        activate(q, at, channel)
        assert bool(q.handoff(SECOND, channel, at)) == (point < 3)
        assert not q.handoff(FIRST, channel, at)
        assert not q.handoff(SECOND, channel, at)
        assert q.history(FIRST)[int(channel == "phone")]["state"] == "unknown"


@pytest.mark.parametrize("c", CHANNELS)
def test_never_apply_a_proof_to_the_same_version_on_another_day_or_copy(tmp_path, c):
    target = tmp_path / "copy"
    target.mkdir()
    packet = phone_proof if c == "phone" else dsn
    with RollRelay(tmp_path) as q:
        q.begin(BUY - TICK)
        activate(q, BUY - TICK, c, subscribe=True)
        q.link(True, BUY)
        assert q.reconcile(BUY)
        first = q.handoff(FIRST, c, BUY)
        assert first and q.observe(round_trip(first, sent=BUY), BUY)
        activate(q, SELL - TICK, c)
        assert q.reconcile(SELL)
        second = q.handoff(SECOND, c, SELL)
        assert second and q.observe(round_trip(second, sent=SELL), SELL)
        t = SELL + 5 * TICK
        q.restore(target)
        with pytest.raises(Invalid):
            q.receive(second, packet(first, t), t)
        assert q.receive(second, packet(second, t), t)
        assert q.receive(first, packet(first, BUY + TICK), t)
        assert not q.handoff(SECOND, c, t)
    with RollRelay(target) as other:
        other.begin(t)
        other.link(True, t)
        other.window(True, t)
        assert not other.pending() and not other.permit(c, Permit.CONTINUE, t)
        with pytest.raises(Invalid):
            other.receive(second, packet(second, t), t)
        assert all(r["blocked"] == "revoked" for r in other.history(SECOND))
        other.follow(c, True, t)
        assert other.permit(c, Permit.CONTINUE, t)
        end = SELL + 361 * TICK
        assert other.reconcile(end)
        assert not other.handoff(RollMessage.SELL_CLOSE, c, end)


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("after", (0, 1, 20, 21, 50, 51, 89, 107, 134))
def test_new_subscription_not_granted_earlier_plan_revisions(tmp_path, channel, after):
    with RollRelay(tmp_path) as q:
        q.begin(BUY - TICK)
        activate(q, BUY - TICK, channel, subscribe=True)
        q.link(True, BUY)
        q.reconcile(BUY)
        t = BUY + after * TICK
        q.follow(channel, False, t)
        activate(q, t, channel, subscribe=True)
        for m in RollMessage:
            if m.start >= t and m.plan == "E1":
                assert q.reconcile(m.start)
                assert not q.handoff(m, channel, m.start)
        activate(q, SELL - TICK, channel)
        assert q.reconcile(SELL) and q.handoff(SECOND, channel, SELL)


def test_new_owner_loses_previous_grant_and_cannot_publish_single_updates(tmp_path):
    with RollRelay(tmp_path) as a, RollRelay(tmp_path) as b:
        a.begin(BUY - TICK)
        activate(a, BUY - TICK, "both", subscribe=True)
        a.link(True, BUY)
        assert a.reconcile(BUY)
        b.begin(BUY)
        with pytest.raises(Stopped):
            a.handoff(FIRST, "phone", BUY)
        b.link(True, BUY)
        assert b.reconcile(BUY) and not b.handoff(FIRST, "phone", BUY)
        activate(b, BUY, "phone")
        with pytest.raises(ValueError):
            b.publish(FIRST, BUY)
        for invalid in (Message.BUY_ORDER, Watch.EXIT, FIRST.value):
            with pytest.raises(ValueError):
                b.handoff(invalid, "phone", BUY)
        assert b.handoff(FIRST, "phone", BUY)
        assert b.reconcile(SELL) and not b.handoff(SECOND, "phone", SELL)


def test_failed_mail_can_only_be_retried_on_the_same_live_version(tmp_path):
    with RollRelay(tmp_path) as q:
        q.begin(BUY - TICK)
        activate(q, BUY - TICK, "both", subscribe=True)
        q.link(True, BUY)
        q.reconcile(BUY)
        a = q.handoff(FIRST, "email", BUY)
        assert a and q.observe(round_trip(a, "temporary", sent=BUY), BUY)
        assert not q.handoff(FIRST, "email", BUY)
        b = q.handoff(FIRST, "email", BUY, retry_of=a)
        assert b and b.attempt == 2 and q.observe(round_trip(b, "temporary", sent=BUY), BUY)
        assert not q.handoff(FIRST, "email", BUY, retry_of=a)
        assert not q.handoff(FIRST, "email", BUY + 21 * TICK, retry_of=b)


@pytest.mark.parametrize("response", ["reject", "no-dsn", "disconnect"])
def test_permanent_rejection_or_missing_evidence_never_authorizes_a_resend(tmp_path, response):
    with RollRelay(tmp_path) as q:
        q.begin(BUY - TICK)
        activate(q, BUY - TICK, "both", subscribe=True)
        q.link(True, BUY)
        assert q.reconcile(BUY)
        ticket = q.handoff(FIRST, "email", BUY)
        assert ticket and not q.observe(round_trip(ticket, response, sent=BUY), BUY)
        assert q.pending() == [ticket]
        assert not q.handoff(FIRST, "email", BUY, retry_of=ticket)
        assert q.handoff(FIRST, "phone", BUY)


def test_redaction_and_ids_across_all_updates():
    refs = set()
    ids = set()
    streams = set()
    for m, c in product(RollMessage, CHANNELS):
        e = encode(Handoff("a" * 32, m, c, 1))
        refs.add(e.reference)
        if c == "email":
            mail = BytesParser(policy=policy.default).parsebytes(e.content)
            body = mail.get_content()
            ids.add(mail["Message-ID"])
            assert not mail["In-Reply-To"] and not mail["References"]
        else:
            body = json.loads(e.content)["message"]
            streams.add(e.sequence)
        assert m.value in body and "B-ROLL / 1" in body
        assert m.start.strftime("%H:%M:%S") in body and m.end.strftime("%H:%M:%S") in body
        assert not any(
            x in body for x in ("元", "股", "现金", "持仓", "限价", "TEST", "戊", "https://", "@")
        )
    assert (len(refs), len(ids), len(streams)) == (14, 7, 2)
