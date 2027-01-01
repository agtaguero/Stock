"""Two matching components on a synthetic connection, no real subscribers."""

import json
import multiprocessing
import socket
from collections import Counter
from dataclasses import replace

import pytest

from services.following.p2_background import Permit, Stopped
from services.following.p2_envelopes import Invalid, Reply, encode
from services.following.p2_order_events import Update
from services.following.p2_order_relay import PlanRelay
from services.following.p2_queue import CHANNELS, Handoff
from services.following.p2_receipt_pair import PairedPlan
from tests.performance.order_notices import at, online, setup
from tests.performance.p2_wire import dsn, phone_proof, round_trip
from tests.performance.receipt_pair import OUTPUT, interrupt, pair_at, render, ticket

ORDER = Update.ORDER


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    def block(*_args, **_kwargs):
        raise AssertionError("本机匿名对端不得联网")

    for op in ("connect", "connect_ex", "listen", "bind", "sendto"):
        monkeypatch.setattr(socket.socket, op, block)
    for op in ("getaddrinfo", "create_connection"):
        monkeypatch.setattr(socket, op, block)


def start(folder, channel):
    run = PairedPlan(folder)
    setup(run)
    online(run, 0)
    t = ticket(run, channel)
    ack = round_trip(t, sent=at(0))
    return run, t, ack


def raw(t, n=10):
    return (phone_proof if t.channel == "phone" else dsn)(t, at(n))


def test_every_permutation_replays_earlier_knowledge_without_later_inputs():
    data = render()
    assert OUTPUT.read_text() == data
    cases = json.loads(data)["orders"]
    assert len(cases) == len({tuple(v["order"]) for v in cases}) == 24
    assert all(len(c["steps"]) == 5 for c in cases)
    assert Counter(x["steps"][2]["results"][2][1][2] for x in cases) == {None: 16, 2045: 4, 2036: 4}
    assert Counter(x["steps"][-1]["results"][2][1][2] for x in cases) == {2045: 4, 2036: 20}
    assert "@" not in data and "test-box" not in data and "relay" not in data


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("stamp", [74, 75, 76])
def test_tied_parts_need_both_do_not_shift_on_replay(tmp_path, channel, reverse, stamp):
    run, t, ack = start(tmp_path, channel)
    with run:
        if reverse:
            assert not run.receive(t, raw(t), at(stamp))
        else:
            assert run.observe(ack, at(stamp))
        assert run.status(t, at(stamp)).state == ("proof" if reverse else "accepted")
        assert run.status(t, at(stamp)).received is None
        assert run.proofs(at(1500)) == (None, None)
        assert run.pending() == [t]
        assert not run.handoff(ORDER, channel, at(stamp), retry_of=t)
        if reverse:
            assert run.observe(ack, at(stamp))
        else:
            assert run.receive(t, raw(t), at(stamp))
        assert pair_at(run, t, at(stamp)) == ["confirmed", stamp, stamp, 10, stamp]
        assert pair_at(run, t, at(stamp - 1)) == ["unknown", None, None, None, None]
        quote = run.review(at(1500))[1].quote
        assert quote and quote.ask_fen == (2045 if stamp == 74 else 2036)
        assert not run.observe(ack, at(100))
        assert not run.receive(t, raw(t), at(101))
        with pytest.raises(Invalid):
            run.receive(t, raw(t, 11), at(102))
        assert pair_at(run, t, at(110)) == ["confirmed", stamp, stamp, 10, stamp]
        assert not run.pending()


@pytest.mark.parametrize("channel", CHANNELS)
def test_unpaired_survives_restart_but_restore_is_stopped(tmp_path, channel):
    run, t, ack = start(tmp_path, channel)
    with run:
        assert not run.receive(t, raw(t), at(11))
        assert not run.observe(Reply(t, "unknown"), at(11))
        assert run.proofs(at(1600)) == (None, None)
        assert not run.handoff(ORDER, channel, at(12), retry_of=t)
        dest = tmp_path / "copy"
        dest.mkdir()
        run.restore(dest)
        with PairedPlan(dest) as restored:
            assert restored.pending() == []
            assert not restored._db.execute("SELECT * FROM claims").fetchall()
            restored.begin(at(13))
            with pytest.raises(Invalid):
                restored.observe(ack, at(14))
            with pytest.raises(Invalid):
                restored.receive(t, raw(t), at(14))
            other = replace(t, scope=restored._scope)
            with pytest.raises(Invalid):
                restored.receive(other, raw(other), at(14))
            assert not restored.handoff(ORDER, channel, at(15))
            assert restored.proofs(at(1600)) == (None, None)
        with PairedPlan(tmp_path) as next_run:
            next_run.begin(at(15))
            with pytest.raises(Stopped):
                run.observe(ack, at(15))
            assert pair_at(next_run, t, at(20)) == ["proof", None, 11, None, None]
            assert next_run.observe(ack, at(20))
            assert pair_at(next_run, t, at(20)) == ["confirmed", 20, 11, 10, 20]
            assert not next_run.handoff(ORDER, channel, at(21))
            assert not next_run.receive(t, raw(t), at(22))
            with pytest.raises(ValueError):
                next_run.observe(ack, at(20))
        assert all(
            x not in (tmp_path / PairedPlan._name).read_bytes()
            for x in (
                b"stock.invalid",
                b"Original-Envelope-Id",
                b'"received":',
                b"delivery-status",
                raw(t),
            )
        )


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("seconds", [959, 960, 1499, 1500])
def test_revoked_or_expired_does_not_restore_a_slot(tmp_path, channel, seconds):
    run, t, ack = start(tmp_path, channel)
    with run:
        assert not run.receive(t, raw(t), at(10))
        if seconds == 959:
            run.follow(channel, False, at(11))
            run.follow(channel, True, at(12))
        else:
            run.link(False, at(12))
        assert run.observe(ack, at(seconds))
        assert run.status(t, at(seconds)).state == "confirmed"
        online(run, seconds)
        assert not run.handoff(ORDER, channel, at(seconds), retry_of=t)
        assert not run.handoff(ORDER, channel, at(seconds))
        row = next(r for r in run.history(ORDER) if r["channel"] == channel)
        assert row["blocked"] == ("revoked" if seconds == 959 else "expired")
        assert run.review(at(seconds - 1))[1].status == "送达未证实"
        assert run.review(at(1600))[1].status == ("计划已失效" if seconds == 1500 else "无合格报价")


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("offset", [-1, 0, 1, None])
def test_correction_checks_matching_channel_when_it_is_first_published(
    tmp_path, channel, reverse, offset
):
    with PairedPlan(tmp_path) as run:
        setup(run)
        online(run, 1500)
        t = ticket(run, channel, Update.CANCELLED, 1500)
        ack = round_trip(t, sent=at(1500))
        proof = raw(t, 1510)
        if reverse:
            assert not run.receive(t, proof, at(1511))
        else:
            assert run.observe(ack, at(1511))
        if offset is not None:
            if reverse:
                assert run.observe(ack, at(1560 + offset))
            else:
                assert run.receive(t, proof, at(1560 + offset))
        run.reconcile(at(1562))
        for ch in CHANNELS:
            action = run.handoff(Update.CORRECTION, ch, at(1562))
            assert bool(action) == (offset in (-1, 0) and ch == channel)
        if offset is None:
            if reverse:
                assert run.observe(ack, at(1563))
            else:
                assert run.receive(t, proof, at(1563))
            run.reconcile(at(1564))
            assert not run.handoff(Update.CORRECTION, channel, at(1565))
        assert run.proofs(at(1600)) == (None, None)


@pytest.mark.parametrize("channel", CHANNELS)
def test_wrong_scope_attempt_time_format_and_channel_do_not_poison_real_match(tmp_path, channel):
    run, t, ack = start(tmp_path, channel)
    with run:
        other = ticket(run, "phone" if t.channel == "email" else "email")
        foreign = replace(t, scope="1" * 32)
        for invalid in (
            b"private-string",
            b"",
            b"* " * 16000,
            raw(t, 30),
            raw(other),
            raw(replace(t, attempt=2)),
            raw(foreign),
        ):
            with pytest.raises(Invalid):
                run.receive(t, invalid, at(25))
            assert run.status(t, at(25)).state == "unknown"
        for wrong in (foreign, replace(t, attempt=2), replace(t, message=Update.MERGED)):
            with pytest.raises(Invalid):
                run.observe(replace(ack, ticket=wrong), at(20))
        assert not run.receive(t, raw(t), at(20))
        assert run.observe(ack, at(22))
        assert not run.observe(ack, at(23))
        assert run.status(other, at(23)).state == "unknown"
        with pytest.raises(Invalid):
            run.record(other, "confirmed", at(24), delivered=at(15))


@pytest.mark.parametrize("channel", CHANNELS)
def test_different_times_before_confirmation_do_not_resolve_or_resend(tmp_path, channel):
    run, t, ack = start(tmp_path, channel)
    with run:
        assert not run.receive(t, raw(t, 10), at(11))
        assert not run.receive(t, raw(t, 11), at(12))
        assert run.status(t, at(11)).state == "proof"
        assert run.status(t, at(12)).state == "conflict"
        assert not run.observe(ack, at(14))
        assert run.proofs(at(1500)) == (None, None)
        assert not run.handoff(ORDER, channel, at(14), retry_of=t)


@pytest.mark.parametrize("first", [0, 1, 2, 3])
def test_different_phone_ids_and_rejection_cannot_open_retry(tmp_path, first):
    ch = "phone" if first < 2 else "email"
    run, t, ack = start(tmp_path, ch)
    with run:
        bad = replace(ack, provider_id="diff-012345") if first < 2 else Reply(t, "failed")
        if first % 2:
            assert not run.receive(t, raw(t), at(10))
            assert not run.observe(bad, at(12))
        else:
            assert run.observe(bad, at(10))
            assert not run.receive(t, raw(t), at(12))
        assert run.status(t, at(12)).state == "conflict"
        assert not run.observe(ack, at(13))
        assert not run.handoff(ORDER, ch, at(13), retry_of=t)
        assert run.proofs(at(1500)) == (None, None)
        assert run.handoff(ORDER, "email" if ch == "phone" else "phone", at(14))


def test_existing_strict_queue_still_requires_prior_acceptance(tmp_path):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, 0)
        t = run.handoff(ORDER, "phone", at(0))
        assert t is not None
        with pytest.raises(Invalid):
            run.receive(t, raw(t), at(20))
        assert run.observe(round_trip(t, sent=at(0)), at(21))
        assert run.proofs(at(1500)) == (None, None)
        assert run.receive(t, raw(t), at(23))


def test_three_separate_attempts_cannot_trade_records(tmp_path):
    run, t, ack = start(tmp_path, "email")
    with run:
        assert run.observe(Reply(t, "failed"), at(10))
        second = run.handoff(ORDER, "email", at(11), retry_of=t)
        assert second and second.attempt == 2
        with pytest.raises(Invalid):
            run.receive(second, raw(t, 14), at(15))
        with pytest.raises(Invalid):
            run.receive(second, raw(second, 10), at(15))
        assert run.observe(Reply(second, "failed"), at(16))
        third = run.handoff(ORDER, "email", at(20), retry_of=second)
        assert third and third.attempt == 3
        assert not run.receive(third, raw(third, 21), at(22))
        assert run.observe(replace(ack, ticket=third), at(23))
        assert pair_at(run, third, at(27)) == ["confirmed", 23, 22, 21, 23]
        assert not run.handoff(ORDER, "email", at(26), retry_of=third)
        assert not run.handoff(ORDER, "email", at(27), retry_of=t)


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("point", range(4))
def test_interrupt_before_and_after_both_commits(tmp_path, channel, reverse, point):
    child = multiprocessing.get_context("spawn").Process(
        target=interrupt, args=(tmp_path, channel, reverse, point)
    )
    child.start()
    try:
        child.join(25)
        assert child.exitcode == 81 + point
    finally:
        if child.is_alive():
            child.terminate()
            child.join(10)
    with PairedPlan(tmp_path) as run:
        run.begin(at(30))
        t = Handoff(run._scope, ORDER, channel, 1)
        assert run._db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert run.status(t, at(30)).state == (
            "unknown"
            if point == 0
            else "confirmed"
            if point == 3
            else "proof"
            if reverse
            else "accepted"
        )
        assert run.pending() == ([] if point == 3 else [t])
        run.window(True, at(31))
        assert run.permit(channel, Permit.CONTINUE, at(32))
        online(run, 33)
        assert not run.handoff(ORDER, channel, at(33), retry_of=t)
        # Replay only the two fixture records from the first attempt.
        ack = Reply(
            t, "accepted", "test" + encode(t).reference[:12] if channel == "phone" else None
        )
        run.observe(ack, at(34))
        run.receive(t, raw(t), at(35))
        status = pair_at(run, t, at(36))
        assert status[0] == "confirmed"
        assert status[-1] == (21 if point == 3 else 34 if point and reverse else 35)
        assert run.pending() == []
        assert len([r for r in run.history(ORDER) if r["channel"] == channel]) == 1
