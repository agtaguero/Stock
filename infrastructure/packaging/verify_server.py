"""Exercise the frozen HTTPS service before producing either Linux download."""

import json
import os
import secrets
import select
import ssl
import subprocess
import sys
import tempfile
from http.client import HTTPSConnection
from pathlib import Path


def verify_history(conn: HTTPSConnection, auth: dict[str, str]) -> None:
    # A simple health check misses incompatible libraries loaded by the worker.
    def post(endpoint: str, payload: dict[str, str]) -> dict:
        conn.request(
            "POST",
            endpoint,
            body=json.dumps(payload),
            headers={**auth, "Content-Type": "application/json"},
        )
        response = conn.getresponse()
        body = response.read()
        if response.status != 200:
            raise RuntimeError(f"Frozen worker failed at {endpoint}: HTTP {response.status}")
        return json.loads(body)

    batch = post("/v1/history/day", {})
    if batch["count"] != 5796:
        raise RuntimeError("Frozen worker did not prepare the full demo dataset")
    if post(f"/v1/history/day/{batch['id']}/verify", {}) != batch:
        raise RuntimeError("Reopening the demo Parquet file did not reproduce its manifest")
    report = post("/v1/verify", {"kind": "history", "batchId": batch["id"]})
    if (
        report["batch_id"] != batch["id"]
        or report["file_sha256"] != batch["sha256"]
        or report["comparable_close_yuan"] != [34.98, 34.90, 35.70]
    ):
        raise RuntimeError("Unexpected result from the frozen history calculation")


def probe(binary: Path, home: Path) -> None:
    key = home / "temporary.key"
    cert = home / "temporary.pem"
    token = home / "token"
    token.write_text(secrets.token_urlsafe(40))
    token.chmod(0o600)
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            key,
            "-out",
            cert,
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
            "-days",
            "1",
        ],
        check=True,
        capture_output=True,
    )
    with subprocess.Popen(
        [
            binary,
            "--data-dir",
            home / "empty",
            "--port",
            "0",
            "--token-file",
            token,
            "--cert",
            cert,
            "--key",
            key,
        ],
        env={"HOME": str(home), "PATH": os.environ["PATH"], "PYTHONTZPATH": "", "LANG": "C.UTF-8"},
        stdout=subprocess.PIPE,
        cwd=home,
    ) as child:
        try:
            if child.stdout is None or not select.select([child.stdout], [], [], 20)[0]:
                raise RuntimeError("Frozen TLS service took too long to start")
            line = child.stdout.readline()
            if not line:
                raise RuntimeError(
                    "Cannot start frozen TLS service. Rebuild with a stock CPython distribution."
                )
            hello = json.loads(line)
            # Trust only this test's ephemeral certificate, never disable hostname verification.
            conn = HTTPSConnection(
                "127.0.0.1",
                hello["port"],
                timeout=55,  # /v1/history allows the worker 45 seconds.
                context=ssl.create_default_context(cafile=str(cert)),
            )
            try:
                conn.request("GET", "/v1/health")
                denied = conn.getresponse()
                denied.read()
                if denied.status != 401:
                    raise RuntimeError("Unauthenticated health request not rejected")
                auth = {"Authorization": "Bearer " + token.read_text()}
                conn.request("GET", "/v1/health", headers=auth)
                result = conn.getresponse()
                data = json.loads(result.read())
                if (
                    result.status != 200
                    or data["instance"] != hello["instance"]
                    or data["source"] != "fixture"
                ):
                    raise RuntimeError("Unexpected HTTPS service identity")
                conn.request("GET", "/v1/research", headers=auth)
                status = json.loads(conn.getresponse().read())
                if (
                    status["plan"]["phase"] != "draft"
                    or status["location"] != "server"
                    or status["requests"]
                    or status["expenseFen"]
                    or status["plan"]["jobs"]
                ):
                    raise RuntimeError("Frozen service did not start with an idle offline plan")
                verify_history(conn, auth)
            finally:
                conn.close()
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    raise


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="stock-tls-check-") as tmp:
        probe(Path(sys.argv[1]).resolve(strict=True), Path(tmp))
    print("Frozen service TLS, authentication and 5,796-row history checks passed.")
