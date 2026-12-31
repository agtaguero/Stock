"""Compare four source backends in new Python processes. No sockets, models or personal data."""

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

PINS = {
    "p18": "ec29a14b5d897a608ea453edcc1020733e1251c3",
    "p19": "07784547ad98489421f9925b1fe5c9000bec605a",
    "before": "eba56229cb93c05f20dd0017b74c5bf0128b446a",
}
ARMS = (*PINS, "candidate")
ORDER = ((0, 1, 3, 2), (1, 2, 0, 3), (2, 3, 1, 0), (3, 0, 2, 1))
ROUNDS = 20
WORKERS = ("fixture", "pilot_resources")
LATER = ("before", "candidate")
MODULES = (
    "uvicorn",
    "fastapi",
    "pydantic",
    "sqlalchemy",
    "packages.contracts.schema",
    "packages.contracts.pilot",
    "packages.contracts.pilot_research",
    "packages.contracts.pilot_resources",
    "packages.contracts.research",
    "packages.contracts.local",
    "services.foundation.storage",
    "services.market.demo",
    "services.market.file_comparison",
    "services.market.imports",
    "services.market.income",
    "services.market.local_history",
    "services.market.p2_audit",
    "services.market.quote_evidence",
    "services.following.inbox",
    "services.following.journal",
    "services.research.pilot",
    "services.research.pilot_cloud",
    "services.research.pilot_teams",
    "services.research.scheduler",
    "apps.server.realtime",
    "apps.server.research",
    "apps.server.api",
    "apps.server.local",
)


async def reject_inputs(client):
    """Run only after first reads. Never pass a valid operation, grant or tool input."""
    headers = {
        "Idempotency-Key": "invalid-fixture",
        "X-Stock-Window": "00000000-0000-4000-8000-000000000001",
    }
    for path in (
        "preferences/personal",
        "verify",
        "research/commands",
        "local/pilot/commands",
        "local/pilot/resources",
        "local/as-of",
        "local/commit",
        "local/probe",
        "local/review/page",
        "local/review/discard",
    ):
        method = "PUT" if path == "preferences/personal" else "POST"
        reply = await client.request(method, "/v1/" + path, headers=headers, json={"extra": 1})
        if reply.status_code != 422 or reply.json() != {
            "detail": "请检查时间、标的、分组和请求参数"
        }:
            raise ValueError("未能按协议拒绝无效请求")


def measure(pilot: bool, audit: bool = False, commands: bool = False) -> dict:
    import secrets
    import tempfile

    sys.path.insert(0, str(Path.cwd()))
    stages = {}
    wall, cpu = time.perf_counter_ns(), time.process_time_ns()

    def split(name: str | None = None):
        nonlocal wall, cpu
        stop, used = time.perf_counter_ns(), time.process_time_ns()
        if name:
            stages[name] = [(stop - wall) // 1000, (used - cpu) // 1000]
        wall, cpu = stop, used

    import apps.server.__main__  # noqa: F401

    split("entry")
    import uvicorn

    split("uvicorn")
    from apps.server.api import build_api

    split("api")

    async def exercise():
        with tempfile.TemporaryDirectory() as directory:
            token = secrets.token_urlsafe(32)
            app = build_api(Path(directory), token, desktop=True)
            split("routes")
            config = uvicorn.Config(
                app,
                loop="asyncio",
                http="h11",
                ws="websockets-sansio",
                lifespan="on",
                access_log=False,
                proxy_headers=False,
                server_header=False,
                log_level="warning",
            )
            config.load()
            split("protocol")
            async with app.router.lifespan_context(app):
                split("store")
                import httpx

                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://synthetic.invalid",
                    headers={
                        "Authorization": "Bearer " + token,
                        "X-Stock-Database": app.state.store.identity,
                    },
                ) as client:
                    # Do not charge import of the *test* transport to the backend.
                    split()

                    async def get(path: str, name: str):
                        response = await client.get("/v1/" + path)
                        if response.status_code != 200:
                            raise ValueError("接口检查失败 " + name)
                        data = response.json()
                        split(name)
                        return data

                    health = await get("health", "health")
                    prefs = await get("preferences/personal", "preferences")
                    snapshot = await get("snapshot?at=14:32:08", "snapshot")
                    editions = await get("local/editions", "editions")
                    if (
                        health["ai"]
                        or health["trading"]
                        or prefs["groups"][0]["symbols"]
                        or len(snapshot["quotes"]) != 13
                        or editions
                    ):
                        raise ValueError("启动样例不一致")
                    if pilot:
                        first = await get("local/pilot", "firstPilot")
                        second = await get("local/pilot", "secondPilot")
                        if (
                            first != second
                            or first["revision"] != 0
                            or first["follow"]["externalSends"] != 0
                        ):
                            raise ValueError("投研回执不一致")
                    if audit:
                        left = await get("local/quote-pairs/sample", "firstPair")
                        right = await get("local/quote-pairs/sample", "secondPair")
                        if (
                            left != right
                            or left["mode"] != "synthetic"
                            or left["aligned"] != 8
                            or left["price_matches"] != 2
                            or left["price_conflicts"] != 1
                            or left["incomparable"] != 5
                            or left["permission_granted"]
                            or left["observation_days"]
                        ):
                            raise ValueError("同刻证据不一致")
                    if commands:
                        from warnings import catch_warnings, simplefilter

                        from pydantic.warnings import UnsupportedFieldAttributeWarning

                        for label in ("firstBodies", "secondBodies"):
                            with catch_warnings(record=True) as notes:
                                simplefilter("always", UnsupportedFieldAttributeWarning)
                                split()
                                await reject_inputs(client)
                                split(label)
                            if any(n.category != UnsupportedFieldAttributeWarning for n in notes):
                                raise ValueError("出现未预期的告警")
                            stages[label + "Warnings"] = len(notes)

    import asyncio

    asyncio.run(exercise())
    return stages


def one(folder: Path, pilot: bool, profile: bool = False) -> dict:
    flags = ["-I", *(["-X", "importtime"] if profile else [])]
    cmd = [sys.executable, *flags, str(Path(__file__).resolve()), "--trial"]
    if pilot:
        cmd.append("--pilot")
    if folder.name in LATER:
        cmd.append("--audit")
    p = subprocess.run(cmd, cwd=folder, capture_output=True, timeout=45, check=False)
    if p.returncode:
        # The synthetic header and application response are never emitted.
        raise RuntimeError("独立进程没有完成核对 " + folder.name)
    if not profile:
        return json.loads(p.stdout)
    cumulative = {}
    for line in p.stderr.decode("utf-8", errors="replace").splitlines():
        match = re.fullmatch(r"import time:\s*\d+\s*\|\s*(\d+)\s*\|\s*([\w.]+)", line)
        if match and match[2] in MODULES:
            cumulative[match[2]] = int(match[1])
    if not {"apps.server.api", "apps.server.local"}.issubset(cumulative):
        raise RuntimeError("缺少启动模块")
    return cumulative


def worker_once(folder: Path, action: str) -> tuple[dict, list[int]]:
    """Measure the whole offline child separately from its own calculation timer."""
    import resource

    if action not in WORKERS:
        raise ValueError("未指定内置动作")

    def used() -> float:
        usage = resource.getrusage(resource.RUSAGE_CHILDREN)
        return usage.ru_utime + usage.ru_stime

    env = {k: v for k, v in os.environ.items() if k in {"PATH", "HOME", "LANG", "TZ", "TMPDIR"}}
    env.update(
        POLARS_MAX_THREADS="2", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", PYTHONUTF8="1"
    )
    cmd = [sys.executable, "-m", "apps.server", "--worker"]
    message = json.dumps({"action": action}).encode()
    start, cpu = time.perf_counter_ns(), used()
    result = subprocess.run(
        cmd, cwd=folder, env=env, input=message, capture_output=True, timeout=45
    )
    clocks = [(time.perf_counter_ns() - start) // 1000, round((used() - cpu) * 1e6)]
    if result.returncode:
        raise RuntimeError("计算子进程退出异常")
    data = json.loads(result.stdout)
    if action == "fixture":
        data.pop("resources")
        if data["volume_ratio"] != 8.06 or data["sample_share_counts"] != [100, 200, 200]:
            raise ValueError("固定因子不一致")
    elif data["resultBp"] != 2500 or data["spentFen"] or data["externalRequests"]:
        raise ValueError("固定额度检查不一致")
    return data, clocks


def worker_readings(locations: dict[str, Path]) -> list[dict]:
    rows = []
    for action in WORKERS:
        frozen, _ = worker_once(locations["before"], action)
        # One unmeasured reference followed by one unmeasured candidate.
        first, _ = worker_once(locations["candidate"], action)
        if first != frozen:
            raise ValueError("首次计算结果不同")
        for i in range(ROUNDS):
            order = LATER if i % 4 in (0, 3) else LATER[::-1]
            for arm in order:
                result, clocks = worker_once(locations[arm], action)
                if result != frozen:
                    raise ValueError("计算结果不同")
                rows.append({"action": action, "round": i + 1, "arm": arm, "us": clocks})
    return rows


def run(root: Path) -> dict:
    builds = {}
    locations = {a: root / a for a in ARMS}
    locks = set()
    for arm, path in locations.items():
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, cwd=path).strip()
        if not re.fullmatch("[0-9a-f]{40}", sha) or PINS.get(arm, sha) != sha:
            raise ValueError("基线提交不一致")
        builds[arm] = sha
        lock = (path / "uv.lock").read_text()
        locks.add(re.sub(r'(?<=name = "guanchao-stock"\n)version = "[^"]+"', "", lock))
    if len(locks) != 1:
        raise ValueError("四份依赖锁不一致")
    # Import profiles are separate warmups, never samples in the timing distribution.
    profiles = {a: one(p, a != "p18", profile=True) for a, p in locations.items()}
    samples = []
    for i in range(ROUNDS):
        for j in ORDER[i % 4]:
            arm = ARMS[j]
            samples.append({"round": i + 1, "arm": arm, "us": one(locations[arm], arm != "p18")})
    return {
        "commits": builds,
        "importsUs": profiles,
        "samples": samples,
        "workers": worker_readings(locations),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trial", action="store_true")
    parser.add_argument("--pilot", action="store_true")
    parser.add_argument("--audit", action="store_true")
    parser.add_argument("--commands", action="store_true")
    parser.add_argument("--root", type=Path)
    args = parser.parse_args()
    if args.trial:
        print(json.dumps(measure(args.pilot, args.audit, args.commands)))
    elif args.root is not None:
        print(json.dumps(run(args.root), separators=(",", ":")))
    else:
        parser.error("需要 --root 或 --trial")
