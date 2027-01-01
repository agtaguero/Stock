"""Time the loopback P0 API before, during and after isolated verification jobs."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import math
import os
import platform
import secrets
import statistics
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter_ns
from typing import TYPE_CHECKING, Any

# Replaying offline reports only needs Record and summarize, even before installing dependencies.
if TYPE_CHECKING:
    import httpx

type Record = dict[str, Any]

ROOT = Path(__file__).resolve().parents[2]
CLOCK = "14:32:08"
ROUTES = {
    "snapshot": f"/v1/snapshot?at={CLOCK}",
    "detail": f"/v1/detail/DEMO01?at={CLOCK}&period=1d",
    "health": "/v1/health",
    "stress": "/v1/verify",
}
DATASET = "demo-20261229-v3"
LOAD_SHA256 = "364ecc2bf95f208a9327e58c1f0980ac07cbd922c1d1b9031c83255676aa3e4a"


def summarize(rows: list[Record]) -> Record:
    summaries = {}
    for key in sorted({row["name"] for row in rows}):
        group = [row for row in rows if row["name"] == key]
        times = sorted(row["ms"] for row in group if row["status"] == "ok")
        timeouts = sum(row["status"] == "timeout" for row in group)
        summaries[key] = {
            "attempts": len(group),
            "valid": len(times),
            "timeouts": timeouts,
            "failures": len(group) - len(times) - timeouts,
            "median_ms": statistics.median(times) if times else None,
            "p95_ms": times[math.ceil(len(times) * 0.95) - 1] if times else None,
            "max_ms": times[-1] if times else None,
        }
    return summaries


def validate(operation: str, data: Record) -> bool:
    if operation == "health":
        return (
            data["source"] == "fixture"
            and data["dataset"] == DATASET
            and data["symbols"] == 13
            and data["ai"] is False
            and data["trading"] is False
            and type(data["busy"]) is bool
        )
    if operation == "stress":
        load = data["load"]
        return (
            load["quote_count"] == load["history_count"] == 5000
            and load["sha256"] == LOAD_SHA256
            and data["return_pct"] == 20
            and data["volume_ratio"] == 8.06
            and data["gaps"] == []
            and data["resources"]["wall_ms"] > 0
        )
    if operation == "snapshot":
        quotes = {q["symbol"]: q for q in data["quotes"]}
        if (
            data["at"] != CLOCK
            or data["dataset"] != DATASET
            or len(data["quotes"]) != 13
            or len(quotes) != 13
        ):
            return False
        quote = quotes["DEMO01"]
    else:
        quote, bars = data["quote"], data["bars"]
        if (
            len(bars) != 213
            or bars[-1]["time"] != "2026-12-29 14:32:00"
            or bars[-1]["complete"] is not False
            or bars[-1]["close"] != 35.58
            or sum(bar["volume"] for bar in bars) != 22_231_600
        ):
            return False
    return quote["symbol"] == "DEMO01" and quote["price"] == 35.58 and quote["time"] == CLOCK


def server_resources(pid: int, phase: str) -> Record:
    """Linux server process only. No worker, desktop or client RSS is added."""
    root = Path("/proc") / str(pid)
    result: Record = {"phase": phase}
    try:
        fields = dict(line.split(":", 1) for line in (root / "status").read_text().splitlines())
        result.update(
            rss_kib=int(fields["VmRSS"].split()[0]),
            peak_rss_kib=int(fields["VmHWM"].split()[0]),
            threads=int(fields["Threads"]),
            fds=sum(1 for _ in (root / "fd").iterdir()),
        )
    except (OSError, KeyError, ValueError):
        result["unavailable"] = True
    return result


def server_env(token: str) -> dict[str, str]:
    keys = ("PATH", "HOME", "LANG", "SYSTEMROOT", "USERPROFILE", "TMPDIR", "TZ")
    return {
        **{name: os.environ[name] for name in keys if name in os.environ},
        "GUANCHAO_TOKEN": token,
        "PYTHONNOUSERSITE": "1",
        "PYTHONTZPATH": "",
        "POLARS_MAX_THREADS": "2",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
    }


class Probe:
    def __init__(self, executable: Path | None = None) -> None:
        self.command = (str(executable),) if executable else (sys.executable, "-m", "apps.server")
        self.raw: list[Record] = []
        self.resources: list[Record] = []
        self.started = perf_counter_ns()
        self.jobs = 0

    def record(self, name: str, start: int) -> Record:
        row = {
            "name": name,
            "started_ms": (start - self.started) / 1e6,
            "ms": (perf_counter_ns() - start) / 1e6,
            "status": "ok",
            "job": self.jobs,
        }
        self.raw.append(row)
        return row

    async def call(self, client: httpx.AsyncClient, op: str, phase: str) -> Record:
        import httpx

        name, start = f"{phase}.{op}", perf_counter_ns()
        try:
            if op == "stress":
                reply = await client.post(ROUTES[op], json={"kind": "stress"}, timeout=50)
            else:
                reply = await client.get(ROUTES[op])
        except httpx.HTTPError as exc:
            row = self.record(name, start)
            row["status"] = "timeout" if isinstance(exc, httpx.TimeoutException) else "failure"
            row["reason"] = type(exc).__name__
            return row
        row = self.record(name, start)  # httpx has received all bytes. Exclude JSON validation.
        row.update(http=reply.status_code, size=len(reply.content))
        if reply.status_code != 200:
            row.update(
                status="timeout" if reply.status_code in (408, 504) else "failure", reason="http"
            )
            return row
        try:
            data = reply.json()
            if not validate(op, data):
                raise ValueError("invalid response")
            if op == "health":
                row["busy"] = data["busy"]
            elif op == "stress":
                row["worker"] = {
                    key: data["resources"][key]
                    for key in ("cpu_ms", "wall_ms", "process_peak_rss_bytes")
                }
        except (KeyError, ValueError, TypeError, IndexError):
            row.update(status="failure", reason="invalid_payload")
        return row

    async def pair(self, client: httpx.AsyncClient, phase: str) -> list[Record]:
        return [await self.call(client, op, phase) for op in ("snapshot", "detail")]

    async def busy(self, client: httpx.AsyncClient) -> bool:
        row = await self.call(client, "health", "control")
        if "busy" not in row:
            raise RuntimeError("health_check_failed")
        return row["busy"]

    async def compare(self, client: httpx.AsyncClient, pid: int, samples: int) -> None:
        self.resources.append(server_resources(pid, "warm"))
        for _ in range(samples):
            await self.pair(client, "baseline")
            if await self.busy(client):
                raise RuntimeError("unexpected_baseline_job")
        self.resources.append(server_resources(pid, "baseline"))
        confirmed = 0
        # Only our POST can hold the lock in this private instance. The two
        # bounding health responses prove each included pair overlapped the job.
        while confirmed < samples and self.jobs < samples + 3:
            self.jobs += 1
            job = asyncio.create_task(self.call(client, "stress", "worker"))
            try:
                while not job.done() and not await self.busy(client):
                    await asyncio.sleep(0.005)
                if not job.done():
                    self.resources.append(server_resources(pid, f"mixed-{self.jobs}"))
                while not job.done() and confirmed < samples:
                    pair = await self.pair(client, "unconfirmed")
                    if not await self.busy(client):
                        break
                    for row in pair:
                        row["name"] = row["name"].replace("unconfirmed.", "mixed.")
                    confirmed += 1
            finally:
                result = await job
            if result["status"] != "ok":
                raise RuntimeError("verification_failed")
            if await self.busy(client):
                raise RuntimeError("worker_slot_still_busy")
            await self.pair(client, "recovery")
        self.resources.append(server_resources(pid, "recovery"))
        if confirmed < samples:
            raise RuntimeError("insufficient_verified_overlap")

    async def serve(self, root: str, phase: str, samples: int) -> None:
        import httpx

        token = secrets.token_urlsafe(48)
        start = perf_counter_ns()
        server = await asyncio.create_subprocess_exec(
            *self.command,
            "--data-dir",
            root,
            "--port",
            "0",
            cwd=ROOT,
            env=server_env(token),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        try:
            assert server.stdout is not None
            try:
                ready = json.loads(await asyncio.wait_for(server.stdout.readline(), 30))
                port, version = ready["port"], ready["version"]
                if type(port) is not int or not 0 < port < 65536:
                    raise ValueError("invalid port")
            except (TimeoutError, KeyError, ValueError, TypeError) as exc:
                row = self.record(f"{phase}.ready", start)
                row["status"] = "timeout" if isinstance(exc, TimeoutError) else "failure"
                raise RuntimeError("server_start_failed") from exc
            self.record(f"{phase}.ready", start)["version"] = version
            async with httpx.AsyncClient(
                base_url=f"http://127.0.0.1:{port}",
                headers={"Authorization": f"Bearer {token}"},
                timeout=5,
                trust_env=False,
                follow_redirects=False,
            ) as client:
                if await self.busy(client):
                    raise RuntimeError("unexpected_initial_job")
                await self.pair(client, phase)
                if samples:
                    await self.compare(client, server.pid, samples)
        finally:
            if server.returncode is None:
                server.terminate()
                try:
                    await asyncio.wait_for(server.wait(), 10)
                except TimeoutError:
                    server.kill()
                    await server.wait()
                    raise RuntimeError("server_shutdown_timeout") from None


def environment() -> Record:
    import httpx

    metadata: Record = {
        "platform": platform.system(),
        "kernel": platform.release(),
        "machine": platform.machine(),
        "python": platform.python_version(),
        "cpu_count": os.cpu_count(),
        "httpx": httpx.__version__,
        "started_utc": datetime.now(UTC).isoformat(),
    }
    if sys.platform == "linux":
        try:
            metadata["cpu_model"] = next(
                line.split(":", 1)[1].strip()
                for line in Path("/proc/cpuinfo").read_text().splitlines()
                if line.startswith("model name")
            )
            metadata["cpu_quota"] = Path("/sys/fs/cgroup/cpu.max").read_text().strip()
            metadata["memory_limit_bytes"] = Path("/sys/fs/cgroup/memory.max").read_text().strip()
        except (StopIteration, IndexError, OSError):
            pass
    try:
        metadata["commit"] = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], text=True, cwd=ROOT, stderr=subprocess.DEVNULL
        ).strip()
        metadata["source_changes"] = bool(
            subprocess.check_output(
                [
                    "git",
                    "status",
                    "--porcelain",
                    "--",
                    "apps/server",
                    "services",
                    "packages/contracts",
                    "tests/performance",
                ],
                cwd=ROOT,
                stderr=subprocess.DEVNULL,
            )
        )
    except (subprocess.CalledProcessError, OSError):
        metadata["commit"] = None
    return metadata


async def run(restarts: int, samples: int, executable: Path | None = None) -> Record:
    report = {
        "environment": environment(),
        "scope": "loopback HTTP, source build, 13 quotes, 213 bars, 5000 + 5000 only in child",
        "dataset": DATASET,
        "clock": CLOCK,
        "load_sha256": LOAD_SHA256,
        "requested": {"restarts": restarts, "pairs_per_phase": samples},
    }
    if executable:
        report["scope"] = report["scope"].replace("source build", "frozen server")
        with executable.open("rb") as binary:
            report["executable_sha256"] = hashlib.file_digest(binary, "sha256").hexdigest()
    probe = Probe(executable)
    try:
        with TemporaryDirectory(prefix="stock-bench-") as root:
            await probe.serve(root, "initial", 0)
            for number in range(1, restarts + 1):
                await probe.serve(root, "restart", samples if number == restarts else 0)
    except RuntimeError as exc:
        report["error"] = str(exc)
    summary = summarize(probe.raw)
    thresholds = {f"restart.{op}": 20 for op in ("ready", "snapshot", "detail")}
    for phase in ("baseline", "mixed"):
        thresholds.update({f"{phase}.{op}": 100 for op in ("snapshot", "detail")})
    report["insufficient_samples"] = [
        key for key, count in thresholds.items() if summary.get(key, {}).get("valid", 0) < count
    ]
    report.update(
        summary=summary,
        server_samples=probe.resources,
        raw=probe.raw,
        completed="error" not in report and all(row["status"] == "ok" for row in probe.raw),
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--restarts", type=int, default=20)
    parser.add_argument("--samples", type=int, default=100)
    parser.add_argument("--server", type=Path, help="已解压且可信的本地 stock-server 可执行文件")
    args = parser.parse_args()
    if args.server is not None:
        if not args.server.is_file() or not os.access(args.server, os.X_OK):
            parser.error("expected an executable file for --server")
        args.server = args.server.resolve()
    if not 1 <= args.restarts <= 100 or not 1 <= args.samples <= 1000:
        parser.error("expected 1..100 restarts and 1..1000 sample pairs")
    report = asyncio.run(run(args.restarts, args.samples, args.server))
    print(json.dumps(report, allow_nan=False, ensure_ascii=False))
    if not report["completed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
