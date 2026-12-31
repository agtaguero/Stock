"""Real SQLite boundaries with fictional consents and no messaging providers."""

import json
import multiprocessing
import socket
from dataclasses import replace
from datetime import timedelta

import pytest

from services.following.p2_queue import Message, Queue, Watch, WatchQueue
from tests.performance.p2_dispatch import claim_watch
from tests.performance.p2_watch import TARGET, render, run

RISK = Watch.RISK
EXIT = Watch.EXIT


def at(offset: int):
    return RISK.start + timedelta(seconds=offset)


@pytest.mark.parametrize("when, entitled", [(-1, True), (0, False), (1, False)])
def test_cancel_one_permission_preserves_only_an_uninterrupted_grant(tmp_path, when, entitled):
    with WatchQueue(tmp_path) as q:
        q.configure("phone", at(-2), team=True, retained=False)
        if when <= 0:
            q.configure("phone", at(when), team=True, retained=True)
        assert q.publish(RISK, at(0))
        if when > 0:
            q.configure("phone", at(when), team=True, retained=True)
        q.configure("phone", at(2), team=False, retained=True)
        q.configure("phone", at(3), team=True, retained=True)
        assert bool(q.handoff(RISK, "phone", at(4))) == entitled
        assert (q.history(RISK)[0]["blocked"] is None) == entitled
        assert q.publish(EXIT, EXIT.start)
        assert q.handoff(EXIT, "phone", EXIT.start)
        assert not q.handoff(EXIT, "phone", EXIT.start)
        assert not q.handoff(EXIT, "email", EXIT.start)
        assert not q.handoff(RISK, "phone", EXIT.start)
        assert q.history(RISK)[0]["blocked"] == ("superseded" if entitled else "revoked")


def test_revocation_after_failure_rejoin_and_older_receipt_cannot_retry(tmp_path):
    with WatchQueue(tmp_path) as q:
        q.configure("email", at(-1), team=False, retained=True)
        q.configure("phone", at(-1), team=True, retained=True)
        assert q.publish(RISK, at(0))
        a = q.handoff(RISK, "email", at(0))
        b = q.handoff(RISK, "phone", at(0))
        assert a and b
        q.record(a, "failed", at(1))
        q.record(b, "accepted", at(1))
        q.configure("email", at(2), team=False, retained=False)
        q.configure("email", at(3), team=False, retained=True)
        assert not q.handoff(RISK, "email", at(4), retry_of=a)
        q.configure("phone", at(5), team=True, retained=False)
        assert not q.handoff(RISK, "phone", at(6))
        q.stop_all(at(7))
        assert q.record(b, "confirmed", at(9), delivered=at(6))
        assert not q.record(b, "confirmed", at(9), delivered=at(6))
        assert all(r["blocked"] == "revoked" for r in q.history(RISK))
        q.publish(EXIT, EXIT.start)
        assert not q.history(EXIT)


def test_late_release_and_out_of_order_recovery(tmp_path):
    with WatchQueue(tmp_path) as q:
        q.configure("email", at(-1), team=False, retained=True)
        q.configure("phone", at(0), team=True, retained=True)
        assert q.publish(EXIT, EXIT.start)
        assert not q.publish(RISK, EXIT.start)
        assert q.history(RISK) == []
        assert not q.handoff(EXIT, "phone", EXIT.end)
        assert not q.handoff(EXIT, "email", EXIT.end)
        assert len(q.history(EXIT)) == 2
        assert all(r["blocked"] == "expired" for r in q.history(EXIT))


def test_restore_stops_both_grants_and_does_not_change_original(tmp_path):
    dest = tmp_path / "copy"
    dest.mkdir()
    with WatchQueue(tmp_path) as q:
        q.configure("email", at(-1), team=False, retained=True)
        q.configure("phone", at(-1), team=True, retained=True)
        q.publish(RISK, at(0))
        t = q.handoff(RISK, "email", at(1))
        assert t is not None
        q.restore(dest)
        assert q.handoff(RISK, "phone", at(2))
        assert q.record(t, "confirmed", at(5), delivered=at(4))
    with WatchQueue(dest) as copy:
        assert not copy.pending()
        assert all(r["blocked"] == "revoked" for r in copy.history(RISK))
        with pytest.raises(ValueError):
            copy.record(t, "failed", at(2))
        copy.configure("phone", at(4), team=False, retained=True)
        assert not copy.handoff(RISK, "phone", at(5))
        assert copy.publish(EXIT, EXIT.start)
        assert not copy.handoff(EXIT, "email", EXIT.start)
        assert copy.handoff(EXIT, "phone", EXIT.start)


def test_only_one_claim_survives_process_crash_and_other_channel_retries(tmp_path):
    with WatchQueue(tmp_path) as q:
        q.configure("phone", at(-1), team=True, retained=True)
        q.configure("email", at(-1), team=False, retained=True)
        assert q.publish(RISK, at(0))
    ctx = multiprocessing.get_context("spawn")
    ready = ctx.Barrier(2)
    contenders = [ctx.Process(target=claim_watch, args=(tmp_path, ready)) for _ in range(2)]
    try:
        for p in contenders:
            p.start()
        for p in contenders:
            p.join(25)
        assert {p.exitcode for p in contenders} == {71, 72}
    finally:
        for p in contenders:
            if p.is_alive():
                p.terminate()
                p.join(5)
    with WatchQueue(tmp_path) as q:
        (old,) = q.pending()
        assert old.message is RISK and old.channel == "phone"
        assert not q.handoff(RISK, "phone", at(1))
        assert not q.handoff(RISK, "phone", at(1), retry_of=old)
        other = q.handoff(RISK, "email", at(1))
        assert other is not None
        assert q.record(other, "failed", at(2))
        sent = q.handoff(RISK, "email", at(3), retry_of=other)
        assert sent and sent.attempt == 2
        assert q.record(sent, "confirmed", at(5), delivered=at(5))
        assert q.record(old, "confirmed", at(8), delivered=at(7))
        assert not q.pending()
        assert len(q.history(RISK)) == 3


def test_monthly_order_and_watch_never_interoperate(tmp_path):
    with Queue(tmp_path) as monthly, WatchQueue(tmp_path) as watch:
        with pytest.raises(ValueError):
            monthly.publish(RISK, at(0))
        with pytest.raises(ValueError):
            watch.publish(Message.BUY_ORDER, at(0))
        watch.configure("phone", at(-2), team=True, retained=True)
        watch.publish(RISK, at(0))
        t = watch.handoff(RISK, "phone", at(1))
        assert t is not None
        with pytest.raises(ValueError):
            monthly.record(t, "failed", at(2))
        with pytest.raises(ValueError):
            watch.record(replace(t, message=Message.BUY_ORDER), "failed", at(2))
        assert monthly.receipts(Message.BUY_ORDER) == (None, None)


def test_all_mixed_channel_choices_equal_the_individual_replays(monkeypatch):
    def forbidden(*args, **kw):
        raise AssertionError("测试收件箱不能联网")

    for op in ("socket", "getaddrinfo", "create_connection"):
        monkeypatch.setattr(socket, op, forbidden)
    text = render()
    assert TARGET.read_bytes() == text.encode()
    result = json.loads(text)
    assert result["externalSends"] == result["orders"] == 0
    cases = result["cases"]
    assert set(cases) == {"normal", "unsubscribe", "offline", "restore"}
    for name, matrix in cases.items():
        assert set(matrix) == {"both", "off", "retained", "team"}
        for p in matrix:
            for e in matrix:
                mixed = run(p, e, name)
                assert mixed == {"phone": matrix[p]["phone"], "email": matrix[e]["email"]}
                for key, ch in ((p, "phone"), (e, "email")):
                    item = mixed[ch]
                    full = key in ("team", "both")
                    keep = key in ("retained", "both")
                    order = full and name in ("normal", "offline")
                    watch = (order or keep) and name != "restore"
                    assert item["orderAllowed"] is order
                    assert bool(item["exit"]["confirmed"]) == watch
                    assert bool(item["risk"]["confirmed"]) == (watch and name != "offline")
    assert cases["offline"]["both"]["email"]["exit"]["confirmed"] == "10:11:10"
    assert cases["offline"]["team"]["phone"]["risk"]["state"] == "expired"
    assert cases["unsubscribe"]["team"]["email"]["risk"]["state"] == "revoked"
    assert cases["unsubscribe"]["retained"]["email"]["risk"]["confirmed"] == "10:05:42"
    assert cases["restore"]["both"]["phone"]["exit"]["state"] == "inactive"
    assert cases["normal"]["both"]["phone"]["risk"]["confirmed"] == "10:05:12"
