"""Bounded, offline calculations in a child process with no bearer token."""

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from services.foundation.storage import Store


def child_command() -> list[str]:
    if getattr(sys, "frozen", False):
        return [sys.executable, "--worker"]
    return [sys.executable, "-m", "apps.server", "--worker"]


def worker() -> None:
    # Input comes only from the server's fixed, non-programmable command list.
    job = json.load(sys.stdin)
    if job["action"] == "prepare":
        from services.market.history import demo_batch, write_batch

        output = write_batch(Path(job["root"]), demo_batch(job["period"]), period=job["period"])
    elif job["action"] == "history":
        from datetime import timedelta

        from services.market.history import verify_batch
        from services.market.instruments import DEMO_DAY, is_session
        from services.quant import run_history, run_minute_history

        root, entry = Path(job["root"]), job["batch"]
        verify_batch(root, entry)
        symbol = job["symbol"]
        # Derive sessions independently. A missing row must never shorten a return window.
        day, days = DEMO_DAY, []
        count = 3 if entry["period"] == "day" else 21
        while len(days) < count:
            if is_session(day):
                days.insert(0, day.isoformat())
            day -= timedelta(days=1)
        calculate = run_history if entry["period"] == "day" else run_minute_history
        output = calculate(
            root / entry["path"],
            batch_id=entry["id"],
            sha256=entry["sha256"],
            instrument_id=symbol,
            sessions=days,
            as_of=job["as_of"],
        )
    elif job["action"] == "load":
        from apps.server.load import load_sample

        output = load_sample()
    elif job == {"action": "pilot_resources"}:
        from services.research.pilot_resources import run_resources_worker

        output = run_resources_worker()
    elif job == {"action": "impact_limits"}:
        from services.research.p2_limit_trial import run_limits

        output = run_limits()
    elif job["action"] == "fixture":
        from services.quant import run_fixture

        output = run_fixture(stress=job.get("stress", False))
    else:
        raise ValueError("未知的计算任务")
    print(json.dumps(output, ensure_ascii=False, default=str, allow_nan=False))


async def compute(job: dict[str, Any]) -> dict[str, Any]:
    # Preserve loader variables for PyInstaller's embedded Python, never app credentials.
    allowed = {"PATH", "HOME", "LANG", "TZ", "LD_LIBRARY_PATH", "TMPDIR", "SYSTEMROOT"}
    env = {k: v for k, v in os.environ.items() if k in allowed or k.startswith("_PYI_")}
    env.update(
        POLARS_MAX_THREADS="2",
        OPENBLAS_NUM_THREADS="1",
        OMP_NUM_THREADS="1",
        PYTHONIOENCODING="utf-8",
        PYTHONUTF8="1",
    )
    process = await asyncio.create_subprocess_exec(
        *child_command(),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(json.dumps(job).encode()), timeout=45)
    except BaseException:
        if process.returncode is None:
            process.kill()
        await process.wait()
        raise
    if process.returncode:
        # Do not include the child traceback or local paths in public errors.
        if os.getenv("GUANCHAO_DEBUG") == "1":
            print(err.decode(errors="replace")[-2000:], file=sys.stderr)
        raise RuntimeError("离线复算没有完成，请检查数据版本或运行环境")
    return json.loads(out)


async def seed(store: "Store", period: str) -> dict[str, Any]:
    current = await asyncio.to_thread(store.batch, period)
    entry = await compute({"action": "prepare", "period": period, "root": str(store.root)})
    await asyncio.to_thread(store.publish, entry, current["id"] if current else None)
    return entry
