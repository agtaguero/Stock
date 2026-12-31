"""The protocol lab is limited to two anonymous sockets on the local machine."""

import json
import socket
from dataclasses import replace
from datetime import timedelta
from email import policy
from email.parser import BytesParser

import pytest

from services.following.p2_envelopes import (
    FROM,
    TO,
    TOPIC,
    Invalid,
    Reply,
    delivered,
    encode,
    mail_reply,
    mobile_reply,
)
from services.following.p2_queue import Handoff, Message, Watch
from services.foundation.rehearsal import second
from tests.performance.p2_wire import dsn, phone_proof, round_trip

PHONE = Handoff("a" * 32, Message.SELL_ORDER, "phone", 1)
EMAIL = replace(PHONE, channel="email")
NOW = Message.SELL_ORDER.start + timedelta(seconds=40)


def parsed(t):
    return BytesParser(policy=policy.default).parsebytes(encode(t).content)


@pytest.mark.parametrize("event", (*Message, *Watch))
def test_plain_safe_content_and_independent_proofs(monkeypatch, event):
    def forbidden(*args, **kwargs):
        raise AssertionError("离线对照不应请求外部主机")

    for name in ("getaddrinfo", "getfqdn", "create_connection", "gethostbyname"):
        monkeypatch.setattr(socket, name, forbidden)
    monkeypatch.setattr(socket.socket, "connect", forbidden)
    monkeypatch.setattr(socket.socket, "bind", forbidden)
    monkeypatch.setattr(socket.socket, "listen", forbidden)
    phone, mail = replace(PHONE, message=event), replace(EMAIL, message=event)
    doc = parsed(mail)
    assert not doc.is_multipart() and doc.get_content_type() == "text/plain"
    assert doc["From"] == FROM and doc["To"] == TO
    assert doc["Date"].datetime == event.start
    assert "观潮 · B 队模拟" in doc["Subject"]
    wire = encode(mail).content
    assert wire.isascii() and b"\n" not in wire.replace(b"\r\n", b"")
    mobile = json.loads(encode(phone).content)
    assert set(mobile) == {"topic", "message", "sequence_id", "title"}
    assert mobile["topic"] == TOPIC and mobile["title"] == doc["Subject"]
    for text in (mobile["message"], doc.get_content()):
        assert event.value in text
        assert all(x.strftime("%H:%M") in text for x in [event.start, event.end])
        for forbidden_text in [
            "http",
            "股",
            "金额",
            "持仓",
            "@",
            "10.50",
            "1,000",
            "1000",
            PHONE.scope,
        ]:
            assert forbidden_text not in text
    for t, receipt in [(phone, phone_proof), (mail, dsn)]:
        r = round_trip(t)
        assert r.state == "accepted"
        when = event.start + timedelta(seconds=40)
        assert delivered(t, r, receipt(t, when), when) == when
        assert encode(t).reference != encode(replace(t, attempt=2)).reference


def test_correction_and_retries_have_separate_scopes_and_thread_ids():
    for order, end, correction in (
        (Message.BUY_ORDER, Message.BUY_CLOSE, Message.BUY_CORRECTION),
        (Message.SELL_ORDER, Message.SELL_CLOSE, Message.SELL_CORRECTION),
    ):
        tickets = [replace(EMAIL, message=m) for m in (order, end, correction)]
        mails = [parsed(t) for t in tickets]
        assert len({m["Message-ID"] for m in mails}) == 3
        assert mails[2]["References"] == mails[2]["In-Reply-To"] == mails[1]["Message-ID"]
        assert "References" not in mails[1] and "References" not in mails[0]
        assert parsed(replace(tickets[2], attempt=3))["Message-ID"] == mails[2]["Message-ID"]
        assert len({encode(replace(t, channel="phone")).sequence for t in tickets}) == 1
    assert encode(PHONE).sequence != encode(replace(PHONE, message=Message.BUY_ORDER)).sequence
    assert encode(PHONE).sequence != encode(replace(PHONE, scope="b" * 32)).sequence
    assert encode(PHONE).reference != encode(EMAIL).reference


def test_library_wire_failures_do_not_confirm_delivery_or_follow_redirects():
    for t in (PHONE, EMAIL):
        assert round_trip(t, "disconnect").state == "unknown"
    assert round_trip(PHONE, "redirect").state == "unknown"
    assert round_trip(EMAIL, "no-dsn").state == "unknown"
    assert round_trip(EMAIL, "reject").state == "unknown"
    assert round_trip(EMAIL, "temporary").state == "failed"
    assert mail_reply(EMAIL, "recipient", 250).state == "unknown"
    assert mail_reply(EMAIL, "data", 250).state == "accepted"
    for status in (False, 250.0, 421, 500, 550, 302, None):
        assert mail_reply(EMAIL, "data", status).state == "unknown"


def test_phone_response_is_bound_to_topic_body_and_attempt():
    body = json.loads(encode(PHONE).content) | dict(
        id="fixture1234", event="message", time=second(NOW)
    )

    def accepted(obj, t=PHONE, code: object = 200):
        return mobile_reply(t, code, json.dumps(obj).encode()).state == "accepted"

    assert accepted(body)
    assert not accepted(body, code=200.0)
    assert not accepted(body, code=307)
    assert not accepted(body, t=replace(PHONE, attempt=2))
    assert not accepted(body, t=replace(PHONE, message=Message.SELL_CLOSE))
    for edits in (
        dict(id=" "),
        dict(event="open"),
        dict(topic="else"),
        dict(time=True),
        dict(message="changed"),
        dict(click="unexpected"),
        dict(sequence_id=1),
        dict(time=second(PHONE.message.end)),
    ):
        assert not accepted(body | edits)
    for raw in (b"", b"{}", b"null", b"\xff", b"x" * 17000, b'{"id":1,"id":1}', b"[" * 1300):
        assert mobile_reply(PHONE, 200, raw).state == "unknown"


@pytest.mark.parametrize(
    "old,new",
    [
        (b"postmaster@stock.invalid", b"postmaster@other.invalid"),
        (b"Original-Envelope-Id: ", b"Original-Envelope-Id: other\r\nOriginal-Envelope-Id: "),
        (b"Original-Envelope-Id:", b"Wrong-Field:"),
        (b"Final-Recipient: rfc822;", b"Final-Recipient: missing;"),
        (b"test-box@", b"wrong@"),
        (b"Action: delivered", b"Action: relayed"),
        (b"Action: delivered", b"Action: delayed"),
        (b"Action: delivered", b"Action: expanded"),
        (b"Status: 2.0.0", b"Status: 4.0.0"),
        (b"Status: 2.0.0", b"Status: 2.0.0\r\nStatus: 2.0.0"),
        (b"Last-Attempt-Date: ", b"Date: "),
        (b"+0800", b"-0000"),
        (b"Reporting-MTA: dns;", b"Reporting-MTA: other;"),
        (b"message/delivery-status", b"text/plain"),
        (b"--test-part--", b"--test-part\r\nContent-Type: text/plain\r\n\r\nfoo\r\n--test-part--"),
    ],
)
def test_mail_rejects_non_delivery_ambiguous_unmatched_or_unclocked_evidence(old, new):
    blob = dsn(EMAIL, NOW)
    assert old in blob
    with pytest.raises(Invalid):
        delivered(EMAIL, Reply(EMAIL, "accepted"), blob.replace(old, new), NOW)


@pytest.mark.parametrize("t,receipt,wrong", [(PHONE, phone_proof, dsn), (EMAIL, dsn, phone_proof)])
def test_no_confirmation_from_a_different_attempt_or_without_matched_acceptance(t, receipt, wrong):
    r = round_trip(t)
    proper = receipt(t, NOW)
    for reply in (
        replace(r, state="failed"),
        replace(r, state="unknown"),
        replace(r, ticket=replace(t, attempt=2)),
        replace(r, provider_id="another1"),
    ):
        with pytest.raises(Invalid):
            delivered(t, reply, proper, NOW)
    for payload in (
        b"",
        b"x" * 20000,
        b"not email",
        proper[:20],
        receipt(t, NOW + timedelta(seconds=1)),
        receipt(t, t.message.start - timedelta(seconds=1)),
        receipt(replace(t, attempt=2), NOW),
        receipt(replace(t, scope="c" * 32), NOW),
        wrong(PHONE if t == EMAIL else EMAIL, NOW),
    ):
        with pytest.raises(Invalid):
            delivered(t, r, payload, NOW)
    with pytest.raises(Invalid):
        delivered(t, r, proper, NOW.replace(tzinfo=None))


def test_public_fields_never_enter_the_envelope():
    for invalid in (
        dict(attempt=True),
        dict(attempt=4),
        dict(scope="user@stock.invalid"),
        dict(message="M9.1"),
        dict(channel="email\ncc: test"),
        dict(scope="A" * 32),
    ):
        with pytest.raises(Invalid):
            encode(replace(PHONE, **invalid))
