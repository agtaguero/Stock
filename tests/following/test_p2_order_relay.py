"""A fixed order timeline. Bind each update to its own attempt, channel and copy."""

import json
import socket
from concurrent.futures import ThreadPoolExecutor
from email import policy
from email.parser import BytesParser
from threading import Barrier

import pytest

from services.following import fixtures
from services.following.delay import Confirmation, compare_confirmed
from services.following.p2_background import Permit, Stopped
from services.following.p2_envelopes import FROM, TO, Invalid, encode
from services.following.p2_order_events import Update
from services.following.p2_order_relay import PlanRelay, RejectedRelay
from services.following.p2_queue import CHANNELS, Message
from tests.performance.order_notices import (
    OUT,
    at,
    both,
    chart,
    online,
    prove,
    render,
    send,
    setup,
)
from tests.performance.p2_wire import dsn, phone_proof, round_trip


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    def block(*_args, **_kwargs):
        raise AssertionError("不得向外投递")

    for op in ("connect", "connect_ex", "listen", "bind", "sendto"):
        monkeypatch.setattr(socket.socket, op, block)
    for op in ("getaddrinfo", "create_connection"):
        monkeypatch.setattr(socket, op, block)


def test_registered_matrix_and_all_statuses():
    text = render()
    assert OUT.read_text(encoding="utf-8") == text
    d = json.loads(text)
    assert d["connection"] == {
        "cases": 216,
        "dispatches": {"B1-P1": 24, "B1-R1": 54, "B1-O1": 12, "B1-F2": 12, "B1-C1": 12},
    }
    assert d["quotes"] == {
        "comparisons": 768,
        "counts": {"候选报价": 350, "计划已失效": 232, "无合格报价": 118, "送达未证实": 68},
    }
    normal, retry, lost, late, refused = d["paths"]
    assert normal["comparisons"][2] == [
        [0, 1, 2040, "候选报价"],
        [70, 75, 2045, "候选报价"],
        [310, 311, 2036, "候选报价"],
        [910, 911, 2048, "候选报价"],
        [1810, None, None, "计划已失效"],
    ]
    assert retry["orders"] == [
        ["email", 1, "failed"],
        ["email", 2, "confirmed"],
        ["phone", 1, "confirmed"],
    ]
    assert retry["comparisons"][2] == normal["comparisons"][2]
    assert retry["comparisons"][1][1] == [160, 311, 2036, "候选报价"]
    assert late["comparisons"][2][1] == [100, 311, 2036, "候选报价"]
    assert not refused["orders"] and refused["comparisons"] == [[], [], []]
    for ch in CHANNELS:
        assert [r["event"] for r in refused[ch]] == ["B1-P1", "B1-R1"]
        assert [r["event"] for r in lost[ch]] == ["B1-P1", "B1-F2", "B1-C1", "B1-C1-R2"]
        assert all(x[-1] == "送达未证实" for x in lost["comparisons"][2][1:])
        for case in (normal, retry, lost, late):
            merged, closed, corrected = case[ch][-3:]
            assert (merged["filled"], merged["remaining"], merged["average_fen"]) == (
                700,
                700,
                2044,
            )
            assert corrected["parent"] == closed["event"] == "B1-C1"
            for event in (closed, corrected):
                assert (
                    event["filled"],
                    event["remaining"],
                    event["cancelled"],
                    event["average_fen"],
                ) == (700, 0, 700, 2044)
            assert corrected["revision"] == 2 and closed["revision"] == 1
            assert all(x["obsolete"] for x in case[ch][:-1]) and not corrected["obsolete"]


def mail(ticket):
    return BytesParser(policy=policy.default).parsebytes(encode(ticket).content)


def test_stable_labels_plan_thread_and_public_text_omit_local_details(tmp_path):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, -60)
        sequences = set()
        messages = []
        for msg, n in [
            (Update.PLAN, -60),
            (Update.ORDER, 0),
            (Update.MERGED, 963),
            (Update.CANCELLED, 1500),
            (Update.CORRECTION, 1560),
        ]:
            run.reconcile(at(n))
            phone = send(run, msg, "phone", n)
            email = send(run, msg, "email", n)
            mobile = json.loads(encode(phone).content)
            sequences.add(mobile["sequence_id"])
            assert set(mobile) == {"title", "message", "sequence_id", "topic"}
            m = mail(email)
            assert m["From"] == FROM and m["To"] == TO and not m.is_multipart()
            assert m["Subject"] == mobile["title"]
            for text in (mobile["message"], m.get_content()):
                assert "TEST19" in text and msg.value in text and f"第 {msg.revision} 版" in text
                for secret in (
                    "股",
                    "20.50",
                    "20.44",
                    "700",
                    "1,400",
                    "1400",
                    "https:",
                    "http:",
                    "@",
                    "持仓",
                ):
                    assert secret not in text
            if msg is Update.CORRECTION:
                assert m["References"] == m["In-Reply-To"] == messages[-1]
            else:
                assert m["References"] is None
            messages.append(m["Message-ID"])
            prove(run, phone, n + 10, n + 10)
            prove(run, email, n + 40, n + 40)
        assert len(sequences) == 1 and len(set(messages)) == 5
        assert [x.event for x in run.received("phone", at(1599))][-1] is Update.CORRECTION
        assert [x.event for x in run.received("email", at(1599))][-1] is Update.CANCELLED
        assert run.received("email", at(1600))[-1].known == 1600
        assert run.received("phone", at(960))[-1].obsolete
        assert not run.received("phone", at(959))[-1].obsolete
        assert not run.received("email", at(-30))
        assert run.received("email", at(5160))[-1].obsolete
        with pytest.raises(ValueError):
            run.handoff(Message.BUY_ORDER, "phone", at(1601))


def test_rejected_order_can_never_acquire_a_slot_or_share_a_receipt(tmp_path):
    with PlanRelay(tmp_path) as yes, RejectedRelay(tmp_path) as no:
        for run in (yes, no):
            setup(run)
            online(run, -60)
        a, b = [send(run, Update.PLAN, "phone", -60) for run in (yes, no)]
        with pytest.raises(Invalid):
            no.receive(a, phone_proof(a, at(-50)), at(-50))
        with pytest.raises(Invalid):
            no.receive(b, phone_proof(a, at(-50)), at(-50))
        for run in (yes, no):
            run.reconcile(at(0))
        assert not no.handoff(Update.ORDER, "phone", at(0))
        assert not yes.handoff(Update.REFUSED, "phone", at(0))
        both(no, Update.REFUSED, 0)
        assert no.received("phone", at(20))[0].parent == "B1-P1"
        for n in (960, 963, 1500, 1560):
            no.reconcile(at(n))
            for m in (Update.ORDER, Update.MERGED, Update.CANCELLED, Update.CORRECTION):
                assert not no.handoff(m, "email", at(n))
        assert not no.review(at(6000)) and no.proofs(at(6000)) == (None, None)


@pytest.mark.parametrize("proof", [1559, 1560, 1561])
def test_old_terminal_evidence_is_frozen_at_correction_even_when_sync_is_late(tmp_path, proof):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, 1500)
        p = send(run, Update.CANCELLED, "phone", 1500)
        e = send(run, Update.CANCELLED, "email", 1500)
        prove(run, p, 1510, 1510)
        run.link(False, at(1530))
        prove(run, e, 1540, proof)
        online(run, 1570)
        assert run.handoff(Update.CORRECTION, "phone", at(1570))
        assert bool(run.handoff(Update.CORRECTION, "email", at(1570))) == (proof <= 1560)
        assert run.proofs(at(2000)) == (None, None)
        assert run.review(at(2000))[1].status == "送达未证实"


def test_revoke_restore_and_late_subscription(tmp_path):
    folder = tmp_path / "copy"
    folder.mkdir()
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, -60)
        both(run, Update.PLAN, -60)
        run.window(True, at(-19))
        run.follow("phone", False, at(-18))
        run.follow("phone", True, at(-17))
        assert run.permit("phone", Permit.CONTINUE, at(-17))
        run.reconcile(at(0))
        assert not run.handoff(Update.ORDER, "phone", at(0))
        t = send(run, Update.ORDER, "email", 0)
        run.restore(folder)
        prove(run, t, 40, 40)
        run.reconcile(at(963))
        assert not run.handoff(Update.MERGED, "phone", at(963))
    with PlanRelay(folder) as run:
        run.begin(at(100))
        online(run, 100)
        with pytest.raises(Invalid):
            run.receive(t, dsn(t, at(40)), at(100))
        assert not run.handoff(Update.ORDER, "email", at(100))
        assert not run.handoff(Update.MERGED, "phone", at(963))
        run.reconcile(at(963))
        assert not run.handoff(Update.MERGED, "email", at(963))
        assert not run.pending()


def test_retry_only_a_known_failure_never_after_supersession(tmp_path):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, 0)
        p = send(run, Update.ORDER, "phone", 0, "disconnect")
        e = send(run, Update.ORDER, "email", 0, "temporary")
        assert not run.handoff(Update.ORDER, "phone", at(60), retry_of=p)
        retry = send(run, Update.ORDER, "email", 60, "temporary", e)
        assert mail(retry)["Message-ID"] == mail(e)["Message-ID"]
        assert encode(retry).reference != encode(e).reference
        assert not run.handoff(Update.ORDER, "email", at(61), retry_of=e)
        for n in (960, 962, 963, 1500, 1560):
            run.reconcile(at(n))
            assert not run.handoff(Update.ORDER, "email", at(n), retry_of=retry)
        assert run.pending() == [p]


def test_late_order_proof_is_history_not_new_action(tmp_path):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, 959)
        t = send(run, Update.ORDER, "phone", 959)
        run.reconcile(at(963))
        x = send(run, Update.MERGED, "phone", 963)
        prove(run, x, 973, 973)
        prove(run, t, 969, 974)
        assert [d.event for d in run.received("phone", at(975))] == [Update.ORDER, Update.MERGED]
        assert run.received("phone", at(975))[0].obsolete
        assert run.proofs(at(975)) == (None, None)
        with pytest.raises(ValueError):
            run.receive(t, phone_proof(t, at(970)), at(975))
        assert chart(run)[1][-1] == "送达未证实"


def test_claim_transaction_after_competing_workers_and_takeover(tmp_path):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, 0)
        ticket = send(run, Update.ORDER, "phone", 0)
        barrier = Barrier(2)

        def resume():
            with PlanRelay(tmp_path) as other:
                other.begin(at(1))
                barrier.wait(timeout=15)
                try:
                    other.window(True, at(1))
                    assert other.permit("email", Permit.CONTINUE, at(1))
                    online(other, 1)
                    return other.handoff(Update.ORDER, "email", at(1))
                except Stopped:
                    return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = [t for t in pool.map(lambda _: resume(), range(2)) if t]
        assert len(winners) == 1
        with pytest.raises(Stopped):
            run.receive(ticket, phone_proof(ticket, at(10)), at(10))
    with PlanRelay(tmp_path) as run:
        run.begin(at(3))
        assert len(run.pending()) == 2
        assert run.observe(round_trip(winners[0], sent=at(2)), at(4))
        prove(run, ticket, 10, 10)
        assert run.proofs(at(9)) == (None, None)
        assert run.proofs(at(10)) == (Confirmation(10, 10), None)


def test_body_and_clock_gate(tmp_path):
    with PlanRelay(tmp_path) as run:
        setup(run)
        online(run, 0)
        t = send(run, Update.ORDER, "phone", 0)
        assert run.proofs(at(10)) == (None, None)
        prove(run, t, 10, 75)
        assert run.review(at(74))[1].status == "送达未证实"
        assert run.review(at(75))[1].status == "无合格报价"
        assert run.review(at(311))[1].quote.ask_fen == 2036
        with pytest.raises(ValueError):
            run.review(at(311), only="both")
        with pytest.raises(ValueError):
            compare_confirmed(fixtures.TAPE, limit_fen=2050, stop_s=1500, phone=10, email=None)
