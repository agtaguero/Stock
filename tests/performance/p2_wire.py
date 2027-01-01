"""In-memory HTTP and SMTP peers. No listening sockets, URL configuration or external DNS."""

import json
import smtplib
import socket
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from email.utils import format_datetime
from http.client import HTTPConnection, RemoteDisconnected
from typing import Literal

from services.following.p2_envelopes import (
    FROM,
    TO,
    Envelope,
    Reply,
    encode,
    mail_reply,
    mobile_reply,
)
from services.following.p2_queue import Handoff
from services.foundation.rehearsal import second

type Behavior = Literal["accept", "disconnect", "temporary", "reject", "redirect", "no-dsn"]


def _check(test: bool):
    if not test:
        raise RuntimeError("离线报文与预期不符")


def _line(f: socket.SocketIO) -> bytes:
    value = f.readline(1001)
    _check(value.endswith(b"\r\n") and len(value) <= 1000)
    return value[:-2]


def _http_peer(f: socket.SocketIO, e: Envelope, behavior: Behavior, sent: datetime | None):
    _check(_line(f) == b"POST / HTTP/1.1")
    headers = {}
    while line := _line(f):
        key, _, value = line.partition(b": ")
        _check(key not in headers)
        headers[key] = value
    _check(
        headers
        == {
            b"Host": b"relay.stock.invalid",
            b"Accept-Encoding": b"identity",
            b"Content-Type": b"application/json",
            b"Content-Length": str(len(e.content)).encode(),
        }
    )
    data = b""
    while len(data) < len(e.content):
        chunk = f.read(len(e.content) - len(data))
        if not chunk:
            raise RuntimeError("本机报文提前结束")
        data += chunk
    _check(data == e.content)
    if behavior == "disconnect":
        return
    if behavior == "redirect":
        f.write(
            b"HTTP/1.1 307 Temporary Redirect\r\nLocation: https://blocked.invalid/\r\nContent-Length: 0\r\n\r\n"
        )
        return
    response = json.dumps(
        dict(
            **json.loads(data),
            id="test" + e.reference[:12],
            event="message",
            time=second(sent) if sent is not None else second(e.ticket.message.start) + 2,
        )
    ).encode()
    f.write(
        b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
        + str(len(response)).encode()
        + b"\r\n\r\n"
        + response
    )


def _smtp_peer(f: socket.SocketIO, e: Envelope, behavior: Behavior):
    f.write(b"220 stock.invalid offline SMTP\r\n")
    _check(_line(f) == b"ehlo client.stock.invalid")
    if behavior == "no-dsn":
        f.write(b"250 stock.invalid\r\n")
        _check(f.read(1) == b"")
        return
    f.write(b"250-stock.invalid\r\n250 DSN\r\n")
    _check(_line(f) == f"mail FROM:<{FROM}> RET=HDRS ENVID={e.reference}".encode())
    f.write(b"250 ok\r\n")
    _check(_line(f) == f"rcpt TO:<{TO}> NOTIFY=SUCCESS,FAILURE,DELAY".encode())
    if behavior in ("temporary", "reject"):
        f.write(b"451 try later\r\n" if behavior == "temporary" else b"550 unavailable\r\n")
        _check(f.read(1) == b"")
        return
    f.write(b"250 ok\r\n")
    _check(_line(f) == b"data")
    f.write(b"354 data\r\n")
    data = []
    while (line := _line(f)) != b".":
        data.append(line.removeprefix(b".") + b"\r\n")
        _check(len(data) < 100)
    _check(b"".join(data) == e.content)
    if behavior != "disconnect":
        f.write(b"250 queued\r\n")


def _receive(s: socket.socket, e: Envelope, behavior: Behavior, sent: datetime | None) -> None:
    with s, s.makefile("rwb", buffering=0) as f:
        if e.ticket.channel == "phone":
            _http_peer(f, e, behavior, sent)
        else:
            _smtp_peer(f, e, behavior)


class _LocalHTTP(HTTPConnection):
    def connect(self):
        raise RuntimeError("离线核对禁止建立连接")


class _LocalMail(smtplib.SMTP):
    def connect(self, *args, **kwargs):
        raise RuntimeError("离线核对禁止建立连接")


def _client(s: socket.socket, e: Envelope) -> Reply:
    t = e.ticket
    if t.channel == "phone":
        conn = _LocalHTTP("relay.stock.invalid")
        conn.sock = s
        try:
            conn.request("POST", "/", e.content, {"Content-Type": "application/json"})
            with conn.getresponse() as r:
                if r.getheader("Content-Type") != "application/json":
                    return Reply(t, "unknown")
                return mobile_reply(t, r.status, r.read(16385))
        except RemoteDisconnected:
            return Reply(t, "unknown")
        finally:
            conn.close()
    client = _LocalMail(local_hostname="client.stock.invalid")
    client.sock = s
    try:
        if client.getreply()[0] != 220 or client.ehlo()[0] != 250 or not client.has_extn("dsn"):
            return Reply(t, "unknown")
        if client.mail(FROM, ["RET=HDRS", "ENVID=" + e.reference])[0] != 250:
            return Reply(t, "unknown")
        status, _ = client.rcpt(TO, ["NOTIFY=SUCCESS,FAILURE,DELAY"])
        if status != 250:
            return mail_reply(t, "recipient", status)
        return mail_reply(t, "data", client.data(e.content)[0])
    except smtplib.SMTPServerDisconnected:
        return Reply(t, "unknown")
    finally:
        client.close()


def round_trip(
    ticket: Handoff, behavior: Behavior = "accept", *, sent: datetime | None = None
) -> Reply:
    """Real library serialization over an anonymous pair of local Unix sockets."""
    _check(
        behavior
        in (
            ("accept", "disconnect", "redirect")
            if ticket.channel == "phone"
            else ("accept", "disconnect", "temporary", "reject", "no-dsn")
        )
    )
    e = encode(ticket)
    if sent is not None:
        _check(second(ticket.message.start) <= second(sent) < second(ticket.message.end))
    client, peer = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
    with client, peer, ThreadPoolExecutor(max_workers=1) as loop:
        client.settimeout(5)
        peer.settimeout(5)
        pending = loop.submit(_receive, peer, e, behavior, sent)
        try:
            return _client(client, e)
        finally:
            client.close()
            pending.result(timeout=10)


def phone_proof(ticket: Handoff, when: datetime) -> bytes:
    _check(ticket.channel == "phone")
    return json.dumps(
        dict(
            attempt=encode(ticket).reference,
            relay="test" + encode(ticket).reference[:12],
            event="received",
            received=second(when),
        )
    ).encode()


def dsn(ticket: Handoff, when: datetime) -> bytes:
    _check(ticket.channel == "email")
    return "\r\n".join(
        [
            "From: postmaster@stock.invalid",
            "To: " + FROM,
            "Date: " + format_datetime(when),
            "Subject: Test delivery report",
            "MIME-Version: 1.0",
            'Content-Type: multipart/report; report-type=delivery-status; boundary="test-part"',
            "",
            "--test-part",
            "Content-Type: text/plain",
            "",
            "Test only.",
            "--test-part",
            "Content-Type: message/delivery-status",
            "",
            "Original-Envelope-Id: " + encode(ticket).reference,
            "Reporting-MTA: dns; stock.invalid",
            "",
            "Final-Recipient: rfc822; " + TO,
            "Action: delivered",
            "Status: 2.0.0",
            "Last-Attempt-Date: " + format_datetime(when),
            "",
            "--test-part--",
            "",
        ]
    ).encode("ascii")
