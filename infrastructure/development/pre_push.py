"""Check exactly the outgoing Git objects, even from a dirty or shared working tree."""

import io
import os
import re
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

CHECK = "infrastructure/development/preflight.py"


def git(*args):
    return subprocess.check_output(["git", *args]).decode().strip()


def outgoing(lines):
    seen = set()
    for line in lines:
        _, source, _, _ = line.split()
        if not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", source):
            raise ValueError("Unexpected Git object ID")
        if not source.strip("0"):  # Branch/tag deletion.
            continue
        commit = git("rev-parse", "--verify", f"{source}^{{commit}}")
        if commit not in seen:
            seen.add(commit)
            yield commit


def validate(commit):
    print(f"Stock pre-push {commit[:12]}", flush=True)
    cache = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir")) / "stock-p0"
    cache.mkdir(mode=0o700, exist_ok=True)
    # Neither checkout nor stash. Omit only large media not consumed by static checks.
    data = subprocess.check_output(
        [
            "git",
            "archive",
            "--format=zip",
            "-0",
            commit,
            "--",
            ".",
            ":(exclude)*.png",
            ":(exclude)*.pdf",
            ":(exclude)*.mp4",
        ]
    )
    with tempfile.TemporaryDirectory(prefix="stock-preflight-") as tmp:
        root = Path(tmp)
        with zipfile.ZipFile(io.BytesIO(data)) as bundle:
            for item in bundle.infolist():
                if stat.S_ISLNK(item.external_attr >> 16):
                    raise SystemExit(f"Cannot verify symbolic link in snapshot: {item.filename}")
            bundle.extractall(root)
        if not (root / CHECK).is_file():
            raise SystemExit(f"{commit[:12]} has no Stock preflight. Push from its own checkout.")
        for lock in ("pnpm-lock.yaml", "pnpm-workspace.yaml", "uv.lock"):
            if (root / lock).read_bytes() != Path(lock).read_bytes():
                raise SystemExit(f"{lock} differs from {commit[:12]}. Use a matching checkout.")
        for name in (".venv", "node_modules"):
            (root / name).symlink_to(Path(name).resolve(strict=True), target_is_directory=True)
        env = os.environ.copy()
        for key in git("rev-parse", "--local-env-vars").splitlines():
            env.pop(key, None)
        env["pnpm_config_verify_deps_before_run"] = "false"
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        subprocess.run(
            [sys.executable, "-I", CHECK, "--cache", str(cache)],
            check=True,
            cwd=root,
            env=env,
            stdin=subprocess.DEVNULL,
        )


if __name__ == "__main__":
    try:
        # Consume all updates before starting child processes.
        for sha in list(outgoing(sys.stdin)):
            validate(sha)
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except (OSError, ValueError) as error:
        sys.exit(f"Cannot validate outgoing commit: {error}")
