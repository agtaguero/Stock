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
                timeout=10,
                context=ssl.create_default_context(cafile=str(cert)),
            )
            try:
                conn.request("GET", "/v1/health")
                denied = conn.getresponse()
                denied.read()
                if denied.status != 401:
                    raise RuntimeError("Unauthenticated health request not rejected")
                conn.request(
                    "GET", "/v1/health", headers={"Authorization": "Bearer " + token.read_text()}
                )
                result = conn.getresponse()
                data = json.loads(result.read())
                if (
                    result.status != 200
                    or data["instance"] != hello["instance"]
                    or data["source"] != "fixture"
                ):
                    raise RuntimeError("Unexpected HTTPS service identity")
                conn.request(
                    "GET", "/v1/research", headers={"Authorization": "Bearer " + token.read_text()}
                )
                status = json.loads(conn.getresponse().read())
                if (
                    status["plan"]["phase"] != "draft"
                    or status["location"] != "server"
                    or status["requests"]
                    or status["expenseFen"]
                    or status["plan"]["jobs"]
                ):
                    raise RuntimeError("Frozen service did not start with an idle offline plan")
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
    print("Frozen service TLS and authentication check passed.")
