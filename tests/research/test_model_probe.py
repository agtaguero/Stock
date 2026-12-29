"""Synthetic wire records. No third-party server, account, installed weights or personal data."""

import json
import time
from contextlib import contextmanager, suppress
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest

from services.research.model_probe import DEFAULT_PORTS, probe_local
from services.research.model_protocol import MAX_BYTES, ProbeError, ProbeSession, Receipt

MODEL = "synthetic-1:q4"
PROTOCOLS = ["llamacpp", "ollama", "openai", "deepseek", "qwen"]


def encode(data):
    return json.dumps(data, ensure_ascii=False).encode()


def answer(protocol, second=False, *, content=None):
    if content is None:
        content = json.dumps(
            {"source": "B" if second else "A", "value": 105600 if second else 123400, "unit": "分"}
        )
    message = {"role": "assistant", "content": content}
    reply_id = "r2" if second else "r1"
    if protocol == "ollama":
        return {
            "model": MODEL,
            "message": message,
            "done": True,
            "done_reason": "stop",
            "prompt_eval_count": 79,
            "eval_count": 21,
            "created_at": f"2026-01-01T00:00:0{1 + second}Z",
        }
    if protocol == "openai":
        return {
            "object": "response",
            "id": reply_id,
            "model": MODEL,
            "status": "completed",
            "output": [
                {
                    "type": "message",
                    "status": "completed",
                    "role": "assistant",
                    "content": [{"type": "output_text", "text": content}],
                }
            ],
            "usage": {"input_tokens": 79, "output_tokens": 21, "total_tokens": 100},
        }
    return {
        "object": "chat.completion",
        "id": reply_id,
        "model": MODEL,
        "choices": [{"index": 0, "finish_reason": "stop", "message": message}],
        "usage": {"prompt_tokens": 79, "completion_tokens": 21, "total_tokens": 100},
    }


def rejected(code, fn, *args, **kwargs):
    with pytest.raises(ProbeError) as caught:
        fn(*args, **kwargs)
    assert caught.value.code == code
    assert "private" not in str(caught.value)


@pytest.mark.parametrize("protocol", PROTOCOLS)
def test_two_fixed_turns_are_independent_of_permitted_research_materials(protocol):
    session = ProbeSession(protocol, MODEL)
    rejected("duplicate", session.accept, encode(answer(protocol)))
    for second in (False, True):
        request = session.request()
        assert request["model"] == MODEL and request["stream"] is False
        assert not {"tools", "tool_choice", "previous_response_id", "user"} & request.keys()
        rejected("duplicate", session.request)
        if protocol == "openai":
            prompt = request["input"]
            assert request["store"] is False
            assert request["max_output_tokens"] == 128
            assert request["text"]["format"]["type"] == "json_schema"
            schema = request["text"]["format"]["schema"]
        else:
            [user] = request["messages"]
            prompt = user["content"]
            assert user["role"] == "user"
            if protocol == "ollama":
                assert request["think"] is False
                assert request["options"]["num_predict"] == 128
                schema = request["format"]
            elif protocol == "deepseek":
                assert request["response_format"] == {"type": "json_object"}
                assert request["thinking"] == {"type": "disabled"}
                schema = None
            else:
                assert request["response_format"]["type"] == "json_schema"
                assert request["response_format"]["json_schema"]["strict"] is True
                schema = request["response_format"]["json_schema"]["schema"]
        if schema:
            assert schema["required"] == ["source", "value", "unit"]
            assert schema["additionalProperties"] is False
            assert schema["properties"]["value"] == {"type": "integer"}
        assert "JSON" in prompt and "DEMO" not in prompt and "青禾" not in prompt
        assert ("2025-04-03" in prompt) == second
        assert ("105600" in prompt) == second
        assert ("123400" in prompt) != second
        receipt = session.accept(encode(answer(protocol, second)), elapsed_ms=12)
        assert receipt == Receipt(1 + second, 105600 if second else 123400, "分", 79, 21, 12)
        rejected("duplicate", session.accept, encode(answer(protocol, second)))
    rejected("duplicate", session.request)


@pytest.mark.parametrize("protocol", PROTOCOLS)
def test_even_valid_second_fact_cannot_reuse_first_response(protocol):
    session = ProbeSession(protocol, MODEL)
    session.request()
    session.accept(encode(answer(protocol)))
    session.request()
    reused = answer(protocol, True)
    key = "created_at" if protocol == "ollama" else "id"
    reused[key] = answer(protocol)[key]
    rejected("duplicate", session.accept, encode(reused))
    rejected("duplicate", session.accept, encode(answer(protocol, True)))


@pytest.mark.parametrize(
    "claim",
    [
        {"source": "B", "unit": "分", "value": 123400},  # future version even with original value
        {"source": "A", "unit": "元", "value": 123400},
        {"source": "A", "unit": "分", "value": 105600},
        {"source": "A", "unit": "分", "value": "123400"},
        {"source": "A", "unit": "分", "value": 123400.0},
        {"source": "A", "unit": "分", "value": True},
        {"source": "A", "unit": "分", "value": 123400, "recommend": "private"},
        {"source": "A", "value": 123400},
    ],
)
def test_partial_or_invented_facts_end_the_session(claim):
    session = ProbeSession("llamacpp", MODEL)
    session.request()
    rejected("mismatch", session.accept, encode(answer("llamacpp", content=json.dumps(claim))))
    rejected("duplicate", session.request)


def test_superseded_source_cannot_explain_new_value():
    session = ProbeSession("qwen", MODEL)
    session.request()
    session.accept(encode(answer("qwen")))
    session.request()
    claim = json.dumps({"source": "A", "unit": "分", "value": 105600})
    rejected("mismatch", session.accept, encode(answer("qwen", True, content=claim)))


def test_responses_allows_one_completed_reasoning_item_but_never_uses_its_text():
    session = ProbeSession("openai", MODEL)
    session.request()
    payload = answer("openai")
    payload["output"].insert(0, {"type": "reasoning", "summary": [{"text": "private"}]})
    assert session.accept(encode(payload)) == Receipt(1, 123400, "分", 79, 21, 0)


@pytest.mark.parametrize(
    "protocol,path,value,reason",
    [
        ("openai", ["output", 0, "type"], "function_call", "tools"),
        ("openai", ["output", 0, "content", 0, "type"], "refusal", "refusal"),
        ("openai", ["output", 0, "status"], "incomplete", "incomplete"),
        ("openai", ["status"], "failed", "incomplete"),
        ("openai", ["incomplete_details"], {"reason": "max_output_tokens"}, "incomplete"),
        ("openai", ["usage", "total_tokens"], 101, "usage"),
        ("qwen", ["choices", 0, "finish_reason"], "length", "incomplete"),
        ("qwen", ["choices", 0, "message", "refusal"], "private", "refusal"),
        ("qwen", ["choices", 0, "message", "function_call"], {"name": "private"}, "tools"),
        ("qwen", ["model"], "substitute", "model"),
        ("llamacpp", ["choices", 0, "message", "role"], "user", "malformed"),
        ("llamacpp", ["choices", 0, "index"], False, "malformed"),
        ("llamacpp", ["usage", "completion_tokens"], True, "usage"),
        ("llamacpp", ["usage", "total_tokens"], 100.0, "usage"),
        ("llamacpp", ["choices", 0, "message", "content"], "{}", "mismatch"),
        ("llamacpp", ["id"], "", "malformed"),
        ("deepseek", ["choices", 0, "message", "content"], "    ", "incomplete"),
        ("deepseek", ["usage", "prompt_tokens"], 0, "usage"),
        ("deepseek", ["error"], {"message": "private"}, "unavailable"),
        ("ollama", ["done"], 1, "incomplete"),
        ("ollama", ["done_reason"], "length", "incomplete"),
        ("ollama", ["eval_count"], 129, "usage"),
        ("ollama", ["message", "tool_calls"], [{"function": "private"}], "tools"),
        ("ollama", ["remote_host"], "private", "local_only"),
        ("ollama", ["created_at"], "2026-01-01", "malformed"),
    ],
)
def test_wrong_protocol_state_never_counts_as_success(protocol, path, value, reason):
    session = ProbeSession(protocol, MODEL)
    session.request()
    payload = answer(protocol)
    item = payload
    for part in path[:-1]:
        item = item[part]
    item[path[-1]] = value
    rejected(reason, session.accept, encode(payload))


@pytest.mark.parametrize(
    "bad",
    [
        b'{"id":"private","id":"r1"}',
        b'{"x":NaN}',
        bytes([255]),
        b"[" * 2000 + b"]" * 2000,
        b"null",
        encode(answer("llamacpp", content='{"source":"A","source":"B"}')),
        encode(answer("llamacpp", content="not JSON")),
    ],
)
def test_bad_outer_and_nested_json(bad):
    session = ProbeSession("llamacpp", MODEL)
    session.request()
    rejected("malformed", session.accept, bad)


def test_invalid_config_and_cloud_channels_do_not_open_a_socket(monkeypatch):
    def fail(*args, **kwargs):
        pytest.fail("unexpected socket")

    monkeypatch.setattr("services.research.model_probe.HTTPConnection", fail)
    assert DEFAULT_PORTS == {"llamacpp": 18090, "ollama": 11434}
    rejected("disabled", probe_local, "llamacpp", MODEL)
    rejected("disabled", probe_local, "ollama", MODEL, enabled=1)
    for protocol in ("openai", "subscription", "deepseek", "qwen", "unknown"):
        rejected("local_only", probe_local, protocol, MODEL, enabled=True)
    for model in ("stock:CLOUD", "stock:abc-Cloud", "remote"):
        rejected("local_only", probe_local, "ollama", model, enabled=True)
    for model in ("http://example.invalid", "../../file", "", "two voices", "a" * 129):
        rejected("config", probe_local, "llamacpp", model, enabled=True)
    for port in ("11434", 1023, True, 65536):
        rejected("config", probe_local, "ollama", MODEL, enabled=True, port=port)
    for timeout in (None, True, -1, 0, float("inf"), float("nan"), 121):
        rejected("config", probe_local, "llamacpp", MODEL, enabled=True, timeout_s=timeout)


def catalogue(protocol):
    if protocol == "ollama":
        return {
            "models": [
                {
                    "name": MODEL,
                    "model": MODEL,
                    "size": 1024,
                    "digest": "a" * 64,
                    "details": {"format": "gguf"},
                }
            ]
        }
    return {
        "object": "list",
        "data": [
            {
                "id": MODEL,
                "object": "model",
                "owned_by": "llamacpp",
                "meta": {"n_params": 1024, "size": 1024},
            }
        ],
    }


@contextmanager
def loopback(*responses):
    """Serve only a scripted sequence of byte strings to an ephemeral local port."""
    calls = []

    class Handler(BaseHTTPRequestHandler):
        def execute(self):
            raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            index = len(calls)
            calls.append((self.command, self.path, dict(self.headers.items()), raw))
            if index >= len(responses):
                self.send_error(500)
                return
            result = responses[index]
            if callable(result):
                result(self)
                return
            body = encode(result)
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_GET = do_POST = execute

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, args=(0.01,))
        thread.start()
        try:
            yield server.server_port, calls
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.parametrize("protocol", ["llamacpp", "ollama"])
def test_socket_only_talks_to_pinned_loopback_with_no_cookie_proxy_or_credentials(
    protocol, monkeypatch
):
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:1")
    monkeypatch.setenv("NO_PROXY", "")
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:1")
    monkeypatch.setenv("OLLAMA_API_KEY", "private")
    if protocol == "llamacpp":
        startup = [catalogue(protocol)]
        expected = [("GET", "/v1/models"), ("POST", "/v1/chat/completions")]
    else:
        startup = [{"cloud": {"disabled": True}}, catalogue(protocol)]
        expected = [("GET", "/api/status"), ("GET", "/api/tags"), ("POST", "/api/chat")]
    with loopback(*startup, answer(protocol), *startup, answer(protocol, True)) as (port, calls):
        result = probe_local(protocol, MODEL, port=port, enabled=True)
    assert [(method, path) for method, path, *_ in calls] == expected * 2
    for method, _, headers, body in calls:
        assert headers["Host"] == f"127.0.0.1:{port}"
        assert not {"cookie", "authorization", "proxy-authorization"} & {x.lower() for x in headers}
        assert b"private" not in body
        if method == "POST":
            assert json.loads(body)["model"] == MODEL
            assert "tools" not in json.loads(body)
        else:
            assert not body
    assert result.protocol == protocol and result.model == MODEL
    assert result.elapsed_ms >= 0 and len(result.receipts) == 2
    assert [(r.revision, r.value_fen, r.unit) for r in result.receipts] == [
        (1, 123400, "分"),
        (2, 105600, "分"),
    ]
    assert all(r.elapsed_ms >= 0 and r.output_tokens == 21 for r in result.receipts)
    assert "content" not in repr(asdict(result))


def test_service_must_reconfirm_the_same_installation_before_second_extraction():
    second = catalogue("llamacpp")
    second["data"][0]["meta"]["size"] += 1
    with loopback(catalogue("llamacpp"), answer("llamacpp"), second) as (port, calls):
        rejected("model", probe_local, "llamacpp", MODEL, port=port, enabled=True)
    assert [method for method, *_ in calls] == ["GET", "POST", "GET"]
    status = {"cloud": {"disabled": True}}
    bad = catalogue("ollama")
    bad["models"][0]["digest"] = "b" * 64
    with loopback(status, catalogue("ollama"), answer("ollama"), status, bad) as (port, calls):
        rejected("model", probe_local, "ollama", MODEL, port=port, enabled=True)
    assert [method for method, *_ in calls].count("POST") == 1


def test_no_synthetic_prompt_when_cloud_status_or_model_identity_is_uncertain():
    for disabled in (False, 1, None):
        with loopback({"cloud": {"disabled": disabled}}) as (port, calls):
            rejected("local_only", probe_local, "ollama", MODEL, enabled=True, port=port)
        assert len(calls) == 1 and calls[0][0] == "GET"
    remote = catalogue("ollama")
    remote["models"][0]["remote_host"] = "private"
    with loopback({"cloud": {"disabled": True}}, remote) as (port, calls):
        rejected("local_only", probe_local, "ollama", MODEL, enabled=True, port=port)
    assert all(method == "GET" for method, *_ in calls)
    for changes in ({"id": "similar-model"}, {"meta": None}, {"owned_by": "private"}):
        models = catalogue("llamacpp")
        models["data"][0].update(changes)
        with loopback(models) as (port, calls):
            rejected("model", probe_local, "llamacpp", MODEL, enabled=True, port=port)
        assert len(calls) == 1 and calls[0][0] == "GET"


def test_failed_first_extraction_permanently_stops_the_round():
    with loopback(catalogue("llamacpp"), answer("llamacpp", second=True)) as (port, calls):
        rejected("mismatch", probe_local, "llamacpp", MODEL, port=port, enabled=True)
    assert len(calls) == 2


@pytest.mark.parametrize(
    "status,headers,reason",
    [
        (301, {"Location": "http://127.0.0.1:1/private"}, "redirect"),
        (403, {}, "denied"),
        (429, {}, "unavailable"),
        (500, {}, "unavailable"),
        (200, {"Content-Length": str(MAX_BYTES + 1)}, "oversize"),
        (200, {"Content-Length": "25"}, "incomplete"),
        (200, {"Content-Type": "text/html"}, "malformed"),
        (200, {"Content-Encoding": "gzip"}, "malformed"),
    ],
)
def test_http_failures_do_not_trigger_redirect_retry_or_return_remote_text(status, headers, reason):
    def broken(handler):
        handler.send_response(status)
        for name, value in {"Content-Type": "application/json", **headers}.items():
            handler.send_header(name, value)
        handler.end_headers()
        with suppress(OSError):
            handler.wfile.write(b"private")

    with loopback(broken) as (port, calls):
        rejected(reason, probe_local, "llamacpp", MODEL, enabled=True, port=port)
    assert len(calls) == 1


def test_slow_body_expires_even_while_bytes_keep_arriving():
    def slow(handler):
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json")
        handler.send_header("Content-Length", "100")
        handler.end_headers()
        with suppress(OSError):
            for _ in range(100):
                handler.wfile.write(b" ")
                time.sleep(0.02)

    with loopback(slow) as (port, calls):
        rejected("timeout", probe_local, "llamacpp", MODEL, enabled=True, port=port, timeout_s=0.2)
    assert len(calls) == 1


def test_catalogue_with_error_never_allows_a_post():
    with loopback({"error": "private", **catalogue("llamacpp")}) as (port, calls):
        rejected("unavailable", probe_local, "llamacpp", MODEL, enabled=True, port=port)
    assert len(calls) == 1 and calls[0][0] == "GET"


def test_chunked_inventory_and_body_are_also_bounded():
    def chunked(handler):
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json")
        handler.send_header("Transfer-Encoding", "chunked")
        handler.end_headers()
        with suppress(OSError):
            for _ in range(2):
                data = b" " * (MAX_BYTES // 2 + 1)
                handler.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
            handler.wfile.write(b"0\r\n\r\n")

    with loopback(catalogue("llamacpp"), chunked) as (port, calls):
        rejected("oversize", probe_local, "llamacpp", MODEL, enabled=True, port=port)
    assert len(calls) == 2


@pytest.mark.parametrize("protocol", PROTOCOLS)
def test_labels_only_lookup_does_not_expose_any_amount(protocol):
    session = ProbeSession(protocol, MODEL, mode="locate")
    for second, row in ((False, "R2"), (True, "R4")):
        request = session.request()
        prompt = request["input"] if protocol == "openai" else request["messages"][0]["content"]
        for private in [
            "123400",
            "105600",
            "123,400",
            "105,600",
            "853100",
            "98500",
            "92700",
            "DEMO",
            "青禾",
            "value=",
        ]:
            assert private not in json.dumps(request, ensure_ascii=False)
        assert ("2025-04-03" in prompt) == second
        assert ("2025-04-02" in prompt) != second
        assert all(key in prompt for key in ("R1", "R2", "R3", "R4"))
        answer_json = json.dumps({"source": "B" if second else "A", "row": row, "unit": "分"})
        reply = session.accept(encode(answer(protocol, second, content=answer_json)))
        assert reply.value_fen == (105600 if second else 123400)
        assert reply.row == row


@pytest.mark.parametrize(
    ("extra", "reason"),
    [
        ({"row": "R1"}, "citation"),
        ({"row": "R3"}, "citation"),
        ({"row": "R4"}, "citation"),
        ({"row": 2}, "citation"),
        ({"row": "R02"}, "citation"),
        ({"row": ["R2"]}, "citation"),
        ({"row": "R2\n"}, "citation"),
        ({"row": "R5"}, "citation"),
        ({"unit": "元"}, "mismatch"),
        ({"source": "B"}, "mismatch"),
        ({"value": 123400}, "mismatch"),
    ],
)
def test_wrong_citation_discards_the_turn_and_prevents_retry(extra, reason):
    session = ProbeSession("llamacpp", MODEL, mode="locate")
    session.request()
    answer_json = json.dumps({"source": "A", "row": "R2", "unit": "分", **extra})
    rejected(reason, session.accept, encode(answer("llamacpp", content=answer_json)))
    rejected("duplicate", session.request)


def test_citation_checks_field_even_when_amounts_are_identical(monkeypatch):
    from dataclasses import replace

    from services.research import model_protocol as p

    original, amendment = p._FILINGS
    monkeypatch.setattr(p, "_FILINGS", (replace(original, value=98500), amendment))
    session = ProbeSession("llamacpp", MODEL, mode="locate")
    session.request()
    reply = answer("llamacpp", content=json.dumps({"source": "A", "row": "R3", "unit": "分"}))
    rejected("citation", session.accept, encode(reply))
    rejected("config", ProbeSession, "llamacpp", MODEL, mode="custom")


@pytest.mark.parametrize("name", ["llamacpp", "ollama"])
def test_full_label_is_matched_locally_and_amounts_never_enter_the_directory(name):
    session = ProbeSession(name, MODEL, mode="aliases")
    for second, target in [(False, "R3"), (True, "R1")]:
        request = session.request()
        prompt = request["messages"][0]["content"]
        assert "本题的“本期归母净利润”全称" in prompt
        by_label = json.loads(prompt.splitlines()[-1])
        assert len(by_label) == 4 and by_label["本期归属于母公司股东的净利润"] == target
        assert set(by_label.values()) == {"R1", "R2", "R3", "R4"}
        assert ("2025-04-03" in prompt) == second
        assert ("2025-04-02" in prompt) != second
        assert not any(
            value in prompt
            for value in ("123400", "105600", "141500", "18100", "92700", "17800", "value=")
        )
        payload = json.dumps(dict(source="B" if second else "A", row=target, unit="分"))
        receipt = session.accept(encode(answer(name, second, content=payload)))
        assert receipt.label == "本期归属于母公司股东的净利润"
        assert (receipt.row, receipt.value_fen) == (target, 105600 if second else 123400)


@pytest.mark.parametrize("name", ["openai", "qwen", "deepseek"])
def test_full_label_challenge_remains_local(name):
    with pytest.raises(ProbeError) as failure:
        ProbeSession(name, MODEL, mode="aliases")
    assert failure.value.code == "local_only"


@pytest.mark.parametrize("row", ["R1", "R2", "R4"])
def test_same_amount_from_last_year_is_not_a_citation_and_cannot_be_retried(row):
    session = ProbeSession("llamacpp", MODEL, mode="aliases")
    session.request()
    payload = json.dumps(dict(source="A", row=row, unit="分"))
    with pytest.raises(ProbeError) as error:
        session.accept(encode(answer("llamacpp", content=payload)))
    assert error.value.code == "citation"
    with pytest.raises(ProbeError) as duplicate:
        session.request()
    assert duplicate.value.code == "duplicate"
