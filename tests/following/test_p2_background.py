"""Closed B-BG timeline, independent permission oracle and real process termination."""

import json
import multiprocessing
import socket
from datetime import timedelta

import pytest

from services.following.p2_background import Background, Permit, Stopped
from services.following.p2_digests import Identity, Period
from services.following.p2_queue import CHANNELS, Message
from tests.performance.p2_background import (
    OUTPUT,
    TICK,
    contend,
    crash,
    report,
    start,
    subscriber,
)
from tests.performance.p2_digests import YES
from tests.performance.p2_wire import dsn, phone_proof, round_trip

ORDER = Message.BUY_ORDER
T = ORDER.start
ON = Permit.CONTINUE


def test_entire_registration_against_an_independent_oracle(monkeypatch):
    def blocked(*_args, **_kwargs):
        raise AssertionError("不允许真实连接")

    for operation in ("connect", "connect_ex", "listen", "bind", "sendto"):
        monkeypatch.setattr(socket.socket, operation, blocked)
    for operation in ("getaddrinfo", "create_connection"):
        monkeypatch.setattr(socket, operation, blocked)
    data = report()
    assert json.loads(OUTPUT.read_text()) == data
    assert len(data["attempts"]) == 144
    for row in data["attempts"]:
        eligible = {"continue", "window"} if row["visible"] else {"continue"}
        linked = row["link"] in ("ready", "resynced")
        assert row["sent"] == [linked and row[c] in eligible for c in CHANNELS]
    assert sum(sum(row["sent"]) for row in data["attempts"]) == 72
    assert len(data["reconnect"]) == 12
    for row in data["reconnect"]:
        diff, plan = row["delay"], row["plan"]
        expected = "1" if diff < 1500 else "2" if diff < 1560 else None
        assert row["handed"] == ([[plan + "." + expected, c] for c in CHANNELS] if expected else [])
        latest = sum(t <= diff for t in (0, 1500, 1560))
        assert len(row["journal"]) == latest
        for i, item in enumerate(row["journal"]):
            assert item == {
                "message": plan + "." + str(i + 1),
                "delay": diff - (0, 1500, 1560)[i],
                "expired": diff >= (1500, 5100, 5160)[i],
                "old": i + 1 < latest,
            }
    assert len(data["corrections"]) == 2
    for row in data["corrections"]:
        assert row["handed"] == ["phone"]
        assert [m["state"] for m in row["before"]] == ["accepted", "confirmed"]
        assert row["after"][0]["delivered"] == 40 and row["after"][0]["known"] == 61
        assert row["after"][1] == row["before"][1]
    assert len(data["reports"]) == 54
    for row in data["reports"]:
        ok = row["permit"] != "off" and (
            row["visible"] or (row["permit"] == "continue" and row["mode"] == "brief")
        )
        assert row["prepared"] == row["handed"] == ok
    assert sum(row["handed"] for row in data["reports"]) == 24


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("point", range(8))
def test_exit_inside_or_after_each_sql_transaction(tmp_path, channel, point):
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
    with Background(tmp_path) as q:
        rows = [r for r in q.history(ORDER) if r["channel"] == channel]
        assert len(q.journal()) == int(point > 0)
        assert [r["state"] for r in rows] == (
            []
            if point == 0
            else [["queued"], ["unknown"], ["accepted"], ["confirmed"]][(point - 1) // 2]
        )
        t = T + 10 * TICK
        with pytest.raises(Stopped):
            q.handoff(ORDER, channel, t)
        q.begin(t)
        assert not q.handoff(ORDER, channel, t)
        assert not q.permit(channel, ON, t)
        q.link(True, t)
        assert q.reconcile(t)
        assert not q.handoff(ORDER, channel, t)
        q.window(True, t)
        assert q.permit(channel, ON, t)
        ticket = q.handoff(ORDER, channel, t)
        assert bool(ticket) == (point <= 2)
        assert not q.handoff(ORDER, channel, t)
        if point in (3, 4, 5, 6):
            (old,) = q.pending()
            if point <= 4:
                assert q.observe(round_trip(old), t)
            proof = (phone_proof if channel == "phone" else dsn)(old, t)
            assert q.receive(old, proof, t + TICK)
            assert not q.pending()
        assert not q.handoff(ORDER, channel, t + TICK)
        assert sum(bool(r["number"]) for r in q.history(ORDER)) == 1


@pytest.mark.parametrize("channel", CHANNELS)
def test_two_concurrent_explicit_takeovers_only_the_last_worker_can_issue(tmp_path, channel):
    with Background(tmp_path) as old:
        start(old, T - TICK, ON, ON)
        ctx = multiprocessing.get_context("spawn")
        barrier = ctx.Barrier(2)
        workers = [ctx.Process(target=contend, args=(tmp_path, channel, barrier)) for _ in range(2)]
        try:
            for proc in workers:
                proc.start()
            for proc in workers:
                proc.join(40)
            assert {proc.exitcode for proc in workers} == {80, 81}
        finally:
            for proc in workers:
                if proc.is_alive():
                    proc.terminate()
                    proc.join(10)
        assert len(old.pending()) == 1
        for action, args in [
            (old.begin, (T,)),
            (old.link, (False, T)),
            (old.stop, (T,)),
            (old.reconcile, (T,)),
            (old.permit, (channel, ON, T)),
            (old.follow, (channel, False, T)),
            (old.handoff, (ORDER, channel, T)),
        ]:
            with pytest.raises(Stopped):
                action(*args)


@pytest.mark.parametrize("period", list(Period))
@pytest.mark.parametrize("mode", ["brief", "detail"])
@pytest.mark.parametrize(
    "change", ["identity", "window", "link", "permit", "other", "replace", "stop"]
)
def test_digest_checks_lifetime_again_even_if_settings_return_to_same_values(
    tmp_path, period, mode, change
):
    with Background(tmp_path) as q:
        t = subscriber(q, "email", mode, period, ON, True)
        check = q.prepare(period, "email", t, YES)
        assert check is not None
        if change == "link":
            q.link(False, t)
            q.link(True, t)
            assert q.reconcile(t)
        elif change == "window":
            q.window(False, t)
            q.window(True, t)
        elif change == "permit":
            assert q.permit("email", Permit.OFF, t)
            assert q.permit("email", ON, t)
        elif change == "other":
            assert q.permit("phone", ON, t)
        elif change == "stop":
            q.stop(t)
        elif change == "replace":
            with Background(tmp_path) as other:
                other.begin(t)
        if change == "stop":
            # Local shutdown discarded the single-use draft before consulting SQLite.
            assert q.hand_report(check, t, YES) is None
            with pytest.raises(Stopped):
                q.prepare(period, "email", t, YES)
            assert not q.issued()
            return
        if change == "replace":
            with pytest.raises(Stopped):
                q.hand_report(check, t, YES)
            assert not q.issued()
            return
        identity = Identity.OTHER if change == "identity" else YES
        allowed = change == "other" or (change == "identity" and mode == "brief")
        assert bool(q.hand_report(check, t, identity)) == allowed
        assert not q.hand_report(check, t, YES)
        if not allowed:
            fresh = q.prepare(period, "email", t, YES)
            assert fresh and q.hand_report(fresh, t, YES)
        assert q.issued() == 1


@pytest.mark.parametrize("channel", CHANNELS)
@pytest.mark.parametrize("seconds", [1, 60, 86400])
@pytest.mark.parametrize("shift", [-1, 0, 1])
def test_grant_boundary_uses_exclusive_end_not_connection_time(tmp_path, channel, seconds, shift):
    t = T + 10 * TICK
    grant_at = t - (seconds + shift) * TICK
    with Background(tmp_path) as q:
        start(q, min(T, grant_at) - TICK, Permit.OFF, Permit.OFF)
        assert q.permit(channel, ON, grant_at, seconds=seconds)
        q.window(False, grant_at)
        assert q.reconcile(t)
        assert bool(q.handoff(ORDER, channel, t)) == (shift < 0)


@pytest.mark.parametrize("channel", CHANNELS)
def test_restore_and_rejoin_cannot_backfill_the_old_generation(tmp_path, channel):
    copy = tmp_path / "restored"
    copy.mkdir()
    with Background(tmp_path) as q:
        q.begin(T - TICK)
        q.window(True, T - TICK)
        q.follow(channel, True, T - TICK)
        assert q.configure_report(channel, "daily", "brief", T - TICK)
        assert q.permit(channel, ON, T - TICK)
        q.link(True, T)
        assert q.reconcile(T)
        q.restore(copy)
        assert q.handoff(ORDER, channel, T)
    with Background(copy) as fresh:
        with pytest.raises(Stopped):
            fresh.reconcile(T)
        fresh.begin(T)
        assert not fresh.reconcile(T)
        fresh.window(True, T)
        assert not fresh.permit(channel, ON, T)
        assert not fresh.configure_report(channel, "daily", "brief", T)
        fresh.follow(channel, True, T)
        fresh.link(True, T)
        assert fresh.reconcile(T)
        assert fresh.permit(channel, ON, T)
        assert not fresh.handoff(ORDER, channel, T)
        assert fresh.history(ORDER)[0]["blocked"] == "revoked"
        next_item = Message.BUY_CLOSE
        assert fresh.reconcile(next_item.start)
        assert fresh.handoff(next_item, channel, next_item.start)
        assert fresh.reconcile(Period.FIRST.end)
        assert not fresh.prepare(Period.FIRST, channel, Period.FIRST.end, YES)


@pytest.mark.parametrize(
    "change", ["stop", "link", "hidden", "rejoin", "off", "due", "expire", "unknown"]
)
def test_retry_revalidates_lease_even_after_explicit_failure(tmp_path, change):
    with Background(tmp_path) as q:
        start(q, T - TICK, ON, Permit.WINDOW)
        assert q.reconcile(T)
        ticket = q.handoff(ORDER, "email", T)
        assert ticket
        assert q.observe(round_trip(ticket, "temporary"), T + TICK)
        at = T + 2 * TICK
        if change == "stop":
            q.stop(at)
            with pytest.raises(Stopped):
                q.handoff(ORDER, "email", at, retry_of=ticket)
            return
        if change == "link":
            q.link(False, at)
            q.link(True, at)
        if change == "hidden":
            q.window(False, at)
        if change == "rejoin":
            q.follow("email", False, at)
            q.follow("email", True, at)
            assert q.permit("email", ON, at)
        if change == "off":
            assert q.permit("email", Permit.OFF, at)
        if change == "due":
            at = ORDER.end
        if change == "expire":
            assert q.permit("email", ON, at, seconds=1)
            at += TICK
        retry = q.handoff(ORDER, "email", at, retry_of=ticket)
        assert bool(retry) == (change == "unknown")
        if retry:
            assert not q.observe(round_trip(retry, "disconnect"), at)
            assert not q.handoff(ORDER, "email", at, retry_of=retry)


def test_only_a_complete_sync_can_advance_a_still_live_prior_version(tmp_path, monkeypatch):
    close, revision = Message.BUY_CLOSE, Message.BUY_CORRECTION
    with Background(tmp_path) as q:
        start(q, T - TICK, ON, ON)
        assert q.reconcile(close.start)
        assert not q.handoff(close, "phone", revision.start)
        real = q._publish_locked

        def rollback(db, m, stamp):
            if m is close:
                raise RuntimeError("资料未到齐")
            return real(db, m, stamp)

        monkeypatch.setattr(q, "_publish_locked", rollback)
        with pytest.raises(RuntimeError):
            q.reconcile(revision.start)
        assert not any(row.message is revision for row in q.journal())
        assert not q.handoff(close, "email", revision.start)
        monkeypatch.setattr(q, "_publish_locked", real)
        assert q.reconcile(revision.start)
        assert not q.handoff(close, "email", revision.start)
        assert not q.handoff(revision, "phone", revision.start)
        assert all(r["blocked"] == "superseded" for r in q.history(close))


def test_no_ambient_permissions_or_unchecked_link_grant(tmp_path):
    with Background(tmp_path) as q:
        q.begin(T - TICK)
        assert not q.reconcile(T - TICK)
        q.window(True, T - TICK)
        assert not q.permit("phone", ON, T - TICK)
        q.follow("phone", True, T - TICK)
        for bad in [0, 86401, False, None, 1.5]:
            with pytest.raises(ValueError):
                q.permit("phone", ON, T - TICK, seconds=bad)
        with pytest.raises(ValueError):
            q.permit("phone", "continue", T - TICK)
        for fn in (q.window, q.link):
            with pytest.raises(ValueError):
                fn(1, T - TICK)
        with pytest.raises(ValueError):
            q.publish(ORDER, T)
        q.link(True, T)
        assert q.reconcile(T)
        assert not q.handoff(ORDER, "phone", T)
        with pytest.raises(ValueError):
            q.permit("phone", ON, T - 2 * timedelta(seconds=1))


@pytest.mark.parametrize("channel", CHANNELS)
def test_renewing_subscription_cannot_reuse_the_old_worker_permit(tmp_path, channel):
    with Background(tmp_path) as q:
        start(q, T - 4 * TICK, ON, ON)
        q.follow(channel, False, T - 3 * TICK)
        q.follow(channel, True, T - 2 * TICK)
        assert q.reconcile(T)
        assert not q.handoff(ORDER, channel, T)
        assert q.permit(channel, ON, T)
        assert q.handoff(ORDER, channel, T)
        other = next(c for c in CHANNELS if c != channel)
        assert q.handoff(ORDER, other, T)


@pytest.mark.parametrize("channel", CHANNELS)
def test_close_reopen_revoke_does_not_trigger_automatic_external_attempt(tmp_path, channel):
    with Background(tmp_path) as q:
        start(q, T - TICK, Permit.WINDOW, Permit.WINDOW)
        q.window(False, T)
        assert q.reconcile(T)
        assert not q.handoff(ORDER, channel, T)
        assert not q.permit(channel, ON, T)
        q.window(True, T + TICK)
        assert not q.pending()
        assert q.handoff(ORDER, channel, T + TICK)
        assert q.permit(channel, ON, T + TICK)
        q.window(False, T + 2 * TICK)
        assert q.permit(channel, Permit.OFF, T + 2 * TICK)
        assert q.reconcile(ORDER.end)
        assert not q.handoff(Message.BUY_CLOSE, channel, ORDER.end)
        assert len(q.pending()) == 1


@pytest.mark.parametrize("channel", CHANNELS)
def test_unresolved_ticket_after_restore_remains_only_an_audit_record(tmp_path, channel):
    target = tmp_path / "copy"
    target.mkdir()
    with Background(tmp_path) as live:
        start(live, T - TICK, ON, ON)
        assert live.reconcile(T)
        ticket = live.handoff(ORDER, channel, T)
        assert ticket
        response = round_trip(ticket)
        assert live.observe(response, T)
        live.restore(target)
        proof = (phone_proof if channel == "phone" else dsn)(ticket, T + TICK)
        assert live.receive(ticket, proof, T + 2 * TICK)
    with Background(target) as restored:
        restored.begin(T + 2 * TICK)
        assert not restored.pending()
        with pytest.raises(ValueError):
            restored.receive(ticket, proof, T + 3 * TICK)
        assert restored.receipts(ORDER) == (None, None)
        record = next(r for r in restored.history(ORDER) if r["channel"] == channel)
        assert record["blocked"] == "revoked" and record["state"] == "accepted"


@pytest.mark.parametrize("period", list(Period))
def test_hidden_detail_mail_cannot_be_released_on_a_previous_identity_check(tmp_path, period):
    with Background(tmp_path) as q:
        t = subscriber(q, "email", "detail", period, ON, True)
        assert not q.prepare(period, "email", t)
        previous = q.prepare(period, "email", t, YES)
        assert previous
        q.window(False, t)
        assert not q.hand_report(previous, t, YES)
        assert not q.prepare(period, "email", t, YES)
        q.window(True, t + TICK)
        assert not q.hand_report(previous, t + TICK, YES)
        assert not q.issued()
