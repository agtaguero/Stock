"""Mail retries must be opt-in, channel-bound and serialized at the original event."""

import json
import multiprocessing
import socket
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from services.following.p2_background import Permit, Stopped
from services.following.p2_envelopes import Invalid, mail_reply
from services.following.p2_receipt_pair import RetryPlan
from tests.performance.mail_retry import (
    HISTORIES,
    MODES,
    ORDER,
    OUTPUT,
    earliest,
    initial,
    interrupted,
    trial,
)
from tests.performance.order_notices import at, online, setup
from tests.performance.p2_wire import dsn
from tests.performance.receipt_pair import ticket


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    def block(*_args, **_kwargs):
        raise AssertionError("本机匿名测试不允许联网")

    for name in ("connect", "connect_ex", "listen", "bind", "sendto"):
        monkeypatch.setattr(socket.socket, name, block)
    for name in ("getaddrinfo", "create_connection"):
        monkeypatch.setattr(socket, name, block)


@pytest.mark.parametrize("history", HISTORIES)
def test_each_history_in_every_environment(tmp_path, history):
    data = json.loads(OUTPUT.read_text(encoding="utf-8"))
    for mode in MODES:
        when = 39 if history == "limit" else 38 if history == "twice" else 11
        [index] = [i for h, m, t, i in data["cases"] if (h, m, t) == (history, mode, when)]
        folder = tmp_path / mode
        folder.mkdir()
        assert trial(folder, history, mode, when) == data["outcomes"][index]


@pytest.mark.parametrize(
    ("history", "needed", "instant"), [("once", "twice", 8), ("twice", "limit", 38)]
)
def test_exclusive_expiry_cannot_create_the_assumed_failure(tmp_path, history, needed, instant):
    with RetryPlan(tmp_path) as run:
        _, prior = initial(run, history, instant)
        assert run.handoff(ORDER, "email", at(instant), retry_of=prior) is None
        assert run.status(prior, at(instant)).state == "failed"
        assert earliest(needed, "expiry") == instant + 1
    with pytest.raises(ValueError, match="未登记"):
        trial(tmp_path, needed, "expiry", instant)


@pytest.mark.parametrize("code", [450, 451, 452, 550, 250, 401, None, True, "451"])
def test_wait_begins_when_refusal_is_known_and_replay_does_not_move_it(tmp_path, code):
    with RetryPlan(tmp_path) as run:
        setup(run)
        online(run, 0)
        mail = ticket(run, "email")
        valid = code in (450, 451, 452)
        response = mail_reply(mail, "recipient", code)
        assert run.observe(response, at(10)) is valid
        assert not run.observe(response, at(14))
        assert run.handoff(ORDER, "email", at(14), retry_of=mail) is None
        sent = run.handoff(ORDER, "email", at(15), retry_of=mail)
        assert bool(sent) is valid
        if sent:
            assert sent.attempt == 2
            assert not run.observe(response, at(16))
            assert run.observe(mail_reply(sent, "data", 451), at(16))
            assert not run.handoff(ORDER, "email", at(45), retry_of=sent)
            assert not run.handoff(ORDER, "email", at(46), retry_of=mail)
            third = run.handoff(ORDER, "email", at(46), retry_of=sent)
            assert third and third.attempt == 3
            assert run.observe(mail_reply(third, "data", 450), at(46))
            assert not run.handoff(ORDER, "email", at(100), retry_of=third)


def allow(run: RetryPlan, n: int):
    run.begin(at(n))
    run.window(True, at(n))
    assert run.permit("email", Permit.CONTINUE, at(n))
    run.window(False, at(n))
    online(run, n)


def test_only_one_ticket_across_concurrent_takeovers_and_a_stale_process(tmp_path):
    with RetryPlan(tmp_path) as original:
        _, first = initial(original, "once", None)
        gate = Barrier(4)

        def claim(_):
            with RetryPlan(tmp_path) as run:
                gate.wait(timeout=20)
                try:
                    allow(run, 8)
                    return run.handoff(ORDER, "email", at(8), retry_of=first)
                except Stopped:
                    return None

        with ThreadPoolExecutor(max_workers=4) as pool:
            winners = list(filter(None, pool.map(claim, range(4))))
        assert len(winners) == 1 and winners[0].attempt == 2
        assert original.pending() == winners
        with pytest.raises(Stopped):
            original.handoff(ORDER, "email", at(8), retry_of=first)
        with RetryPlan(tmp_path) as new:
            allow(new, 9)
            assert new.handoff(ORDER, "email", at(9), retry_of=first) is None


def test_proof_disputing_a_previous_refusal_leaves_no_further_retries(tmp_path):
    with RetryPlan(tmp_path) as run:
        _, first = initial(run, "once", None)
        second = run.handoff(ORDER, "email", at(8), retry_of=first)
        assert second
        assert run.observe(mail_reply(second, "data", 451), at(8))
        assert not run.receive(first, dsn(first, at(1)), at(9))
        assert run.status(first, at(8)).state == "failed"
        assert run.status(first, at(9)).state == "conflict"
        assert not run.handoff(ORDER, "email", at(38), retry_of=second)
        assert run.proofs(at(100))[1] is None


@pytest.mark.parametrize("before", [True, False])
def test_retry_is_durable_but_authority_is_not_restored(tmp_path, before):
    with RetryPlan(tmp_path) as run:
        _, prior = initial(run, "once", None)
    child = multiprocessing.get_context("spawn").Process(
        target=interrupted, args=(tmp_path, before)
    )
    child.start()
    try:
        child.join(25)
        assert child.exitcode == (81 if before else 82)
    finally:
        if child.is_alive():
            child.terminate()
            child.join(10)
    with RetryPlan(tmp_path) as reopened:
        with pytest.raises(Stopped):
            reopened.handoff(ORDER, "email", at(10), retry_of=prior)
        allow(reopened, 10)
        assert bool(reopened.handoff(ORDER, "email", at(10), retry_of=prior)) is before
        [pending] = reopened.pending()
        assert pending.attempt == 2
        dest = tmp_path / "copy"
        dest.mkdir()
        reopened.restore(dest)
        with RetryPlan(dest) as copy:
            copy.begin(at(11))
            copy.window(True, at(11))
            assert not copy.permit("email", Permit.CONTINUE, at(11))
            assert copy.pending() == []
            with pytest.raises(Invalid):
                copy.observe(mail_reply(pending, "data", 451), at(11))
            assert not copy.handoff(ORDER, "email", at(11))
