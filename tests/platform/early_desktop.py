"""One stdin byte authorizes opening a new, disposable desktop data directory."""

import json
import os
import secrets
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def check(executable: list[str], root: Path) -> None:
    assert sys.platform.startswith("linux") and not root.exists()
    env = {k: os.environ[k] for k in ("HOME", "PATH", "LANG", "TMPDIR", "TZ") if k in os.environ}
    env.update(GUANCHAO_TOKEN=secrets.token_urlsafe(36), PYTHONNOUSERSITE="1", PYTHONUTF8="1")
    command = [*executable, "--desktop", "--data-dir", str(root), "--prepare-desktop"]
    for signal in (b"", b"0", b"\x00\x01"):
        run = subprocess.run(
            command, env=env, input=signal, check=True, capture_output=True, timeout=30
        )
        assert not root.exists() and not run.stdout
    # Only the first byte is consumed by the barrier. A following shutdown
    # event must be visible to the service without another write by Electron.
    run = subprocess.run(
        command, env=env, input=b"\x01\x00", check=True, capture_output=True, timeout=30
    )
    ready = json.loads(run.stdout)
    assert ready["protocol"] == 1 and 1 <= ready["port"] <= 65535
    assert len(ready["instance"]) == 32 and (root / "database/stock.sqlite3").is_file()
    assert env["GUANCHAO_TOKEN"].encode() not in run.stdout + run.stderr


if __name__ == "__main__":
    assert os.getuid() != 0 and len(sys.argv) == 1
    with TemporaryDirectory() as folder:
        check(["/opt/guanchao-stock-p1/resources/backend/stock-server"], Path(folder) / "root")
    print("Desktop preparation verified: EOF, two refusals, activation and parent close.")
