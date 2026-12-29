"""Measure source imports and initialisation in a fresh Python process per sample."""

import importlib
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def trial() -> dict[str, dict[str, float]]:
    stages = {}
    wall, cpu = time.perf_counter(), time.process_time()

    def mark(name: str) -> None:
        nonlocal wall, cpu
        now, used = time.perf_counter(), time.process_time()
        stages[name] = {
            "wall_ms": round(1000 * (now - wall), 3),
            "process_ms": round(1000 * (used - cpu), 3),
        }
        wall, cpu = now, used

    # Intentionally stagger imports. No application or web packages before this point.
    for key, module in (
        ("entry", "apps.server.__main__"),
        ("uvicorn", "uvicorn"),
        ("fastapi", "fastapi"),
        ("contracts", "packages.contracts.schema"),
        ("storage", "services.foundation.storage"),
    ):
        importlib.import_module(module)
        mark(key)
    import asyncio
    import secrets

    from apps.server import api

    mark("api")
    # Measure the first immutable snapshot separately. build_api will reuse it.
    first = api.snapshot("14:32:08")
    assert len(first.quotes) == 13
    mark("snapshot")

    async def create() -> None:
        with tempfile.TemporaryDirectory() as path:
            app = api.build_api(Path(path), secrets.token_urlsafe(32))
            mark("routes")
            async with app.router.lifespan_context(app):
                assert app.state.store.identity
                mark("new_store")

    asyncio.run(create())
    return stages


def main() -> None:
    if sys.argv[1:] == ["--trial"]:
        print(json.dumps(trial()))
        return
    samples = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    if not 1 <= samples <= 200:
        raise ValueError("expected 1 to 200 clean processes")
    for i in range(samples):
        payload = subprocess.check_output(
            [sys.executable, "-m", "tests.performance.startup", "--trial"], timeout=60
        )
        data = json.loads(payload)
        print(json.dumps({"name": "startup", "number": i + 1, "data": data}), flush=True)
    print(json.dumps({"name": "end", "samples": samples}))


if __name__ == "__main__":
    main()
