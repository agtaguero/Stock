"""Exercise the same ledger through an HTTP-shaped, entirely in-memory boundary."""

import json
import os
import socket
from dataclasses import asdict
from multiprocessing import get_context

import pytest

from services.research import p2_http_replay as transport
from services.research.model_protocol import MAX_BYTES
from services.research.p2_reconcile import Review
from services.research.p2_reservations import PROVIDERS
from services.research.pilot_protocol import MODELS
from tests.performance.p2_http_replay import CASES, GOOD, OUT, exchange, render
from tests.performance.p2_reconcile import control, reading, reply

TYPE = (b"Content-Type", b"text/event-stream")


def test_matrix_matches_separate_accounting_and_offline_replay(monkeypatch):
    def offline(*args, **kw):
        pytest.fail("network access during offline rehearsal")

    for obj, attr in (
        (socket.socket, "connect"),
        (socket.socket, "connect_ex"),
        (socket, "getaddrinfo"),
        (socket, "create_connection"),
    ):
        monkeypatch.setattr(obj, attr, offline)
    monkeypatch.setenv("HTTPS_PROXY", "http://example.invalid:1")
    # Raw credentials, unreviewed response headers and request bodies are never exported.
    s = render()
    assert "test-private" not in s and ".invalid" not in s and "B-SIX" not in s
    assert s == OUT.read_text(encoding="utf-8")
    report = json.loads(s)
    assert report["blockedBeforeSend"] == 12
    assert report["providers"] == list(PROVIDERS)
    assert len(report["rows"]) == len(set(CASES)) == 26
    for row in report["rows"]:
        # 3 providers x 2 steps x (meter before, after or after takeover)
        # 9 one-turn plus 9 two-turn studies, eventually billed 1 and 3 units.
        assert (row["runs"], row["calls"], row["settled"], row["held"]) == (18, 27, 36, 12)
        assert row["applied"] == (12 if row["case"] in GOOD else 0)
        assert row["usable"] == (6 if row["case"] in GOOD else 0)
        assert row["waitSeconds"] == (17 if row["case"] in ("limited", "server") else None)


@pytest.mark.parametrize("provider", PROVIDERS)
def test_body_exact_model_and_signed_calculation_only(tmp_path, provider):
    with Review(tmp_path) as review:
        for step, stage in enumerate(("tool", "verdict")):
            now = 100 + step * 3
            turn = transport.issue(review, provider, stage, control(provider), now)
            assert turn and "B-SIX" not in repr(turn)
            expected = "/v1/responses" if provider == "openai" else "/v1/chat/completions"
            assert turn.path == expected
            body = json.loads(turn.body)
            assert body["model"] == MODELS[provider] and body["stream"] is True
            assert b"test-private" not in turn.body and b"Authorization" not in turn.body
            if provider == "openai":
                assert body["store"] is False
            else:
                assert body["stream_options"] == {"include_usage": True}
            if not step:
                assert len(body["tools"]) == 1 and b"420" not in turn.body
                assert len(body["input" if provider == "openai" else "messages"]) == 1
                assert not transport.issue(review, provider, "verdict", control(provider), now)
            else:
                data = (
                    body["input"][-1]["output"]
                    if provider == "openai"
                    else body["messages"][-1]["content"]
                )
                assert json.loads(data) == {
                    "sample": "B-SIX/v1",
                    "unit": "bp",
                    "grossBp": 560,
                    "costBp": 140,
                    "netBp": 420,
                    "benchmarkBp": 500,
                }
            result = exchange(review, turn, stage, "bytes", now + 1)
            assert result == transport.Result("complete", "recorded")
            assert transport.receive(
                review, turn.ticket, now + 1, 200, [TYPE], [reply(provider, stage)]
            ) == transport.Result("complete", "duplicate")
            assert not review.apply(provider, stage, control(provider), now + 1)
            assert review.meter(reading(turn.ticket), now + 2) == "recorded"
            assert review.apply(provider, stage, control(provider), now + 2)
        assert review.state(provider, 105).usable


@pytest.mark.parametrize(
    "status,more,outcome",
    [
        (True, [], "http"),
        (None, [], "http"),
        (600, [], "http"),
        (204, [], "http"),
        (302, [], "redirect"),
        (200, [(b"content-type", b"test-private")], "headers"),
        (200, [(b"bad\nhead", b"test-private")], "headers"),
        (200, [(b"X-Test", b"bad\rtest-private")], "headers"),
        (200, [(b"x", b"x" * 16384)], "headers"),
        (200, [(b"x", b"ok")] * 96, "headers"),
        (200, [("key", b"value")], "headers"),
        (200, [(b"content-length", b"0")], "length"),
        (200, [(b"content-length", b"-1")], "length"),
        (200, [(b"content-length", b"1, 1")], "length"),
        (200, [(b"content-length", b"9" * 90)], "length"),
        (200, [(b"content-length", b"1"), (b"Content-Length", b"1")], "headers"),
        (200, [(b"transfer-encoding", b"chunked"), (b"content-length", b"1")], "headers"),
        (200, [(b"content-encoding", b"gzip")], "encoding"),
        (200, [(b"Transfer-Encoding", b"deflate")], "headers"),
        (429, [(b"retry-after", b"8"), (b"Retry-After", b"9")], "headers"),
    ],
)
def test_error_has_no_free_text_and_never_pulls_body(tmp_path, status, more, outcome):
    def unread():
        pytest.fail("read body after response was declined")
        yield b""

    with Review(tmp_path) as review:
        t = transport.issue(review, "openai", "tool", control("openai"), 100)
        result = transport.receive(review, t.ticket, 101, status, [TYPE, *more], unread())
        assert result == transport.Result(outcome, "incomplete")
        assert review.state("openai", 101).held == 2
        assert not review.apply("openai", "tool", control("openai"), 102)
        assert not transport.issue(review, "openai", "tool", control("openai"), 103)


@pytest.mark.parametrize(
    "raw,expected",
    [
        (b"7", 7),
        (b"0", 0),
        (b"86400", 86400),
        (b"86401", None),
        (b"2.4", None),
        (b"4, 4", None),
        (b"+1", None),
        (b"test-private", None),
        (b"9" * 1100, None),
    ],
)
def test_retry_after_hint_is_bounded_and_never_schedules(tmp_path, raw, expected):
    p = "deepseek"
    with Review(tmp_path) as review:
        turn = transport.issue(review, p, "tool", control(p), 100)
        result = transport.receive(
            review, turn.ticket, 101, 429, [(b"retry-after", raw)], [reply(p, "tool")]
        )
        assert result == transport.Result("limited", "incomplete", expected)
        assert "test-private" not in json.dumps(asdict(result))
        assert review.state(p, 102).calls == 1
        assert not transport.issue(review, p, "tool", control(p), 199)
        assert review.state(p, 199).calls == 1


@pytest.mark.parametrize("case", ["limited", "broken", "revoked", "stopped"])
def test_route_isolation_and_global_stop(tmp_path, case):
    p, q = "openai", "qwen"
    with Review(tmp_path) as review:
        a = transport.issue(review, p, "tool", control(p), 100)
        assert a
        exchange(review, a, "tool", case, 101)
        assert review.meter(reading(a.ticket), 102) == "recorded"
        assert not review.apply(p, "tool", control(p), 102)
        assert not transport.issue(review, p, "verdict", control(p), 103)
        # Only an explicit, independent question to a pre-approved route is possible.
        assert review.state(q, 103).calls == 0
        b = transport.issue(review, q, "tool", control(q), 104)
        assert bool(b) == (case != "stopped")
        if b:
            assert exchange(review, b, "tool", "pieces", 105).acknowledgement == "recorded"
            assert review.meter(reading(b.ticket), 105) == "recorded"
            assert review.apply(q, "tool", control(q), 106)


@pytest.mark.parametrize(
    "case", ["bad-chunk", "empty-loop", "headers-timeout", "lost", "fake-charset"]
)
def test_refuse_invalid_input_even_with_whole_valid_answer(tmp_path, case):
    p = "qwen"
    msg = reply(p, "tool")

    def parts():
        yield msg
        if case == "empty-loop":
            for _ in range(MAX_BYTES):
                yield b""
        if case == "bad-chunk":
            yield "test-private"

    def headers():
        if case == "headers-timeout":
            raise TimeoutError("test-private")
        if case == "lost":
            raise OSError("test-private")
        yield (
            TYPE
            if case != "fake-charset"
            else (b"content-type", b"text/event-stream;charset=latin1")
        )

    with Review(tmp_path) as review:
        t = transport.issue(review, p, "tool", control(p), 100)
        result = transport.receive(review, t.ticket, 101, 200, headers(), parts())
        assert result.acknowledgement == "incomplete"
        assert (
            result.outcome
            == {
                "bad-chunk": "broken",
                "empty-loop": "oversize",
                "headers-timeout": "timeout",
                "lost": "broken",
                "fake-charset": "media",
            }[case]
        )
        assert "test-private" not in repr(result)
        assert review.state(p, 101).streams == 0


def leave(folder, link):
    review = Review(folder)
    tickets = []
    for p, case in zip(PROVIDERS, ("whole", "limited", "lost-end"), strict=True):
        turn = transport.issue(review, p, "tool", control(p), 100)
        result = exchange(review, turn, "tool", case, 100)
        tickets.append((turn.ticket, result.outcome))
    link.send(tickets)
    link.close()
    os._exit(77)


def test_separate_process_after_handoff_and_no_meter(tmp_path):
    ctx = get_context("spawn")
    read, write = ctx.Pipe(False)
    child = ctx.Process(target=leave, args=(tmp_path, write))
    child.start()
    write.close()
    try:
        assert read.poll(30)
        rows = read.recv()
        child.join(30)
        assert child.exitcode == 77
    finally:
        read.close()
        if child.is_alive():
            child.terminate()
            child.join(5)
    assert [kind for _, kind in rows] == ["complete", "limited", "timeout"]
    with Review(tmp_path) as review:
        review.recover(120)
        for n, (t, result) in enumerate(rows):
            clock = 120 + 4 * n
            p = t.scope.provider
            state = review.state(p, clock + 0)
            assert state.calls == 1 and state.held == 2 and state.slots == 1
            assert state.streams == int(result == "complete")
            assert review.meter(reading(t), clock + 1) == "recorded"
            assert review.meter(reading(t), clock + 1) == "duplicate"
            assert not review.apply(p, "tool", control(p), clock + 2)
            assert not transport.issue(review, p, "verdict", control(p), clock + 2)
            final = review.state(p, clock + 3)
            assert final.held == final.slots == final.conclusions == 0
            assert final.calls == final.meters == final.weekly == 1
