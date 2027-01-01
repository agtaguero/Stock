"""Verify first use in an isolated interpreter, before any other test builds these schemas."""

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier


def _exercise() -> None:
    from fastapi.testclient import TestClient

    from apps.server.api import build_api

    token = "first-use-fixture-" * 3
    auth = {"Authorization": "Bearer " + token}
    with TemporaryDirectory() as root:
        # A new server must create v5 tables without importing a desktop or a
        # delivery implementation. A desktop can then use that same library.
        standalone = build_api(Path(root), token)
        with TestClient(standalone, headers=auth) as server:
            db = standalone.state.store.identity
            headers = {"X-Stock-Database": db}
            assert (
                server.post("/v1/local/pilot/limits", headers=headers, json={}).status_code == 403
            )
            assert server.get("/v1/local/pilot", headers=headers).status_code == 403
            assert server.get("/v1/health").json()["trading"] is False
            assert "services.following.schema" in sys.modules
            assert "services.following.journal" not in sys.modules
            assert "packages.contracts.pilot" not in sys.modules
            assert "apps.server.local" not in sys.modules

        app = build_api(Path(root), token, desktop=True)
        with TestClient(app, headers=auth) as client:
            assert app.state.store.identity == db
            assert client.get("/v1/local/quote-pairs/sample").status_code == 403
            deferred = {
                "services.research.pilot",
                "services.quant.pilot_holdout",
                "services.research.pilot_cloud",
                "services.research.pilot_teams",
            }
            assert client.get("/v1/local/pilot").status_code == 403
            assert client.get("/v1/health").json()["trading"] is False
            assert not deferred.intersection(sys.modules)
            assert "services.market.p2_audit" not in sys.modules
            assert "services.market.income" not in sys.modules
            gate = Barrier(12, timeout=15)
            paths = ["/v1/local/pilot", "/v1/local/quote-pairs/sample", "/v1/preferences/personal"]

            def get(n):
                gate.wait()
                response = client.get(paths[n % 3], headers=headers)
                assert response.status_code == 200
                return response.json()

            with ThreadPoolExecutor(max_workers=12) as pool:
                values = list(pool.map(get, range(12)))
            for n, result in enumerate(values):
                assert result == values[n % 3]
            assert values[0]["follow"]["externalSends"] == 0 and values[0]["revision"] == 0
            assert values[1]["aligned"] == 8 and values[1]["permission_granted"] is False
            assert values[2]["groups"][0]["symbols"] == []
            assert deferred.issubset(sys.modules)
            assert "services.market.p2_audit" in sys.modules
            assert "services.market.income" not in sys.modules
            # Exercise each JSON body before schema export or other tests can build
            # its adapter. Supply valid headers so the body is what fails validation.
            command_headers = {
                **headers,
                "Idempotency-Key": "cold-start-test",
                "X-Stock-Window": "00000000-0000-4000-8000-000000000001",
            }
            for path in (
                "preferences/personal",
                "verify",
                "research/commands",
                "local/pilot/commands",
                "local/pilot/resources",
                "local/pilot/limits",
                "local/as-of",
                "local/commit",
                "local/probe",
                "local/review/page",
                "local/review/discard",
            ):
                method = "PUT" if path == "preferences/personal" else "POST"
                response = client.request(
                    method, "/v1/" + path, headers=command_headers, json={"extra": 1}
                )
                assert response.status_code == 422, path
                assert response.json() == {"detail": "请检查时间、标的、分组和请求参数"}, path
            assert client.get("/v1/preferences/personal").json() == values[2]
            assert client.get("/v1/local/pilot", headers=headers).json() == values[0]

    from pydantic import ValidationError

    from packages.contracts.pilot_resources import PilotResources
    from services.research.pilot_resources import run_resources

    raw = run_resources()
    gate = Barrier(12, timeout=15)

    def load(n):
        gate.wait()
        bad = ({"total": True}, {"unknownField": 0}, {"spentFen": 1})[n % 3]
        if n % 2 == 0:
            return PilotResources.model_validate_json(json.dumps(raw)).model_dump() == raw
        try:
            PilotResources.model_validate({**raw, **bad})
        except ValidationError:
            return True
        return False

    with ThreadPoolExecutor(max_workers=12) as pool:
        assert all(list(pool.map(load, range(12))))


def test_concurrent_first_use_after_standalone_store():
    subprocess.run(
        [sys.executable, "-I", "-Werror::UserWarning", str(Path(__file__).resolve())],
        timeout=60,
        check=True,
    )


def test_workers_skip_storage_and_contracts_for_static_results():
    script = """
import os,runpy,sys
sys.path.insert(0,os.getcwd())
sys.argv=["apps.server","--worker"]
runpy.run_module("apps.server",run_name="__main__")
assert "sqlalchemy" not in sys.modules
assert "services.foundation.storage" not in sys.modules
assert "packages.contracts.schema" not in sys.modules
"""
    for name in ("fixture", "pilot_resources", "impact_limits"):
        process = subprocess.run(
            [sys.executable, "-I", "-c", script],
            input=json.dumps({"action": name}),
            text=True,
            stdout=subprocess.PIPE,
            check=True,
            timeout=20,
            cwd=Path(__file__).resolve().parents[2],
        )
        result = json.loads(process.stdout)
        if name == "fixture":
            assert result["sample_share_counts"] == [100, 200, 200]
        elif name == "impact_limits":
            assert result["version"] == "B-IMPACT/1"
        else:
            assert result["resultBp"] == 2500 and not result["externalRequests"]


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    _exercise()
