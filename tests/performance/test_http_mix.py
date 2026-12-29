"""Statistics, failure handling and busy-window checks without opening any sockets."""

import asyncio
import json
import os

import httpx

from .http_mix import CLOCK, DATASET, LOAD_SHA256, Probe, summarize


def test_nearest_rank_excludes_errors_but_keeps_every_attempt():
    rows = [{"name": "mixed.detail", "status": "ok", "ms": n} for n in range(20, 0, -1)]
    rows += [
        {"name": "mixed.detail", "status": "timeout", "ms": 5000},
        {"name": "mixed.detail", "status": "failure", "ms": 1},
        {"name": "worker.stress", "status": "failure", "ms": 1},
    ]
    summary = summarize(rows)
    assert summary["mixed.detail"] == {
        "attempts": 22,
        "valid": 20,
        "timeouts": 1,
        "failures": 1,
        "median_ms": 10.5,
        "p95_ms": 19,
        "max_ms": 20,
    }
    assert summary["worker.stress"]["p95_ms"] is None


def test_timeout_and_invalid_payload_do_not_count_as_fast_responses():
    async def run():
        probe = Probe()

        def mock(request):
            if request.method == "POST":
                return httpx.Response(504, content=b"secret")
            if request.url.path.endswith("snapshot"):
                raise httpx.ReadTimeout("secret")
            return httpx.Response(200, json={"quote": "secret"})

        async with httpx.AsyncClient(
            transport=httpx.MockTransport(mock), base_url="http://127.0.0.1"
        ) as client:
            await probe.pair(client, "baseline")
            await probe.call(client, "stress", "worker")
        assert [row["status"] for row in probe.raw] == ["timeout", "failure", "timeout"]
        assert "secret" not in json.dumps(probe.raw)

    asyncio.run(run())


def test_only_two_confirming_busy_samples_qualify_a_mixed_pair():
    async def run():
        probe = Probe()
        busy = False
        checks = 0
        released = asyncio.Event()
        quotes = [{"symbol": f"DEMO{i:02}", "time": CLOCK, "price": 35.58} for i in range(1, 14)]
        bars = [{"volume": 0}] * 212 + [
            {
                "time": "2026-12-29 14:32:00",
                "volume": 22_231_600,
                "complete": False,
                "close": 35.58,
            }
        ]

        async def mock(request):
            nonlocal busy, checks
            if request.method == "POST":
                assert json.loads(request.content) == {"kind": "stress"}
                released.clear()
                busy, checks = True, 0
                await asyncio.wait_for(released.wait(), 2)
                busy = False
                return httpx.Response(
                    200,
                    json={
                        "load": {"quote_count": 5000, "history_count": 5000, "sha256": LOAD_SHA256},
                        "gaps": [],
                        "return_pct": 20,
                        "volume_ratio": 8.06,
                        "resources": {"wall_ms": 1, "cpu_ms": 1, "process_peak_rss_bytes": None},
                    },
                )
            if request.url.path == "/v1/health":
                if busy:
                    checks += 1
                    if checks == 2:
                        released.set()
                        # The first job ends halfway through a pair. Reject this
                        # pair, then accept a full pair during the second job.
                        busy = probe.jobs != 1
                return httpx.Response(
                    200,
                    json={
                        "source": "fixture",
                        "dataset": DATASET,
                        "symbols": 13,
                        "ai": False,
                        "trading": False,
                        "busy": busy,
                    },
                )
            if request.url.path == "/v1/snapshot":
                return httpx.Response(200, json={"at": CLOCK, "dataset": DATASET, "quotes": quotes})
            return httpx.Response(200, json={"quote": quotes[0], "bars": bars})

        async with httpx.AsyncClient(
            transport=httpx.MockTransport(mock), base_url="http://127.0.0.1"
        ) as client:
            await probe.compare(client, os.getpid(), 1)
        assert all(row["status"] == "ok" for row in probe.raw)
        pairs = [(row["name"], row["job"]) for row in probe.raw if row["name"].endswith(".detail")]
        assert pairs == [
            ("baseline.detail", 0),
            ("unconfirmed.detail", 1),
            ("recovery.detail", 1),
            ("mixed.detail", 2),
            ("recovery.detail", 2),
        ]

    asyncio.run(run())


def test_packaged_benchmark_uses_only_the_test_token_and_local_executable(tmp_path, monkeypatch):
    from .http_mix import server_env

    binary = tmp_path / "directory with spaces" / "stock-server"
    assert Probe(binary).command == (str(binary),)
    assert Probe().command[1:] == ("-m", "apps.server")
    monkeypatch.setenv("GUANCHAO_TOKEN", "unrelated")
    monkeypatch.setenv("HTTP_PROXY", "unrelated")
    monkeypatch.setenv("PYTHONPATH", "unrelated")
    values = server_env("test-only")
    assert "HTTP_PROXY" not in values
    assert "PYTHONPATH" not in values
    assert values["GUANCHAO_TOKEN"] == "test-only"
