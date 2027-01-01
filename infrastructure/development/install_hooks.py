"""Enable the tracked push check for a new development clone, never replace hooks."""

import os
import subprocess
import sys
from pathlib import Path


def install(explicit: bool) -> None:
    if not explicit and (
        os.getenv("CI") or os.getenv("GITHUB_ACTIONS") or not Path(".git").exists()
    ):
        return
    if not os.access(".githooks/pre-push", os.X_OK):
        raise SystemExit("Missing executable .githooks/pre-push")
    config = subprocess.run(
        ["git", "config", "--get", "core.hooksPath"], capture_output=True, text=True
    )
    if config.returncode == 0 and config.stdout.strip() == ".githooks":
        return
    hooks = Path(
        subprocess.check_output(["git", "rev-parse", "--git-path", "hooks"], text=True).strip()
    )
    if config.returncode != 1 or any(not p.name.endswith(".sample") for p in hooks.glob("*")):
        print("Existing Git hooks preserved. Chain .githooks/pre-push manually.", file=sys.stderr)
        if explicit:
            raise SystemExit(1)
        return
    if not explicit:
        trees = subprocess.check_output(["git", "worktree", "list", "--porcelain"], text=True)
        if trees.count("worktree ") != 1:
            print("Shared checkout unchanged. See docs/ci-preflight.md before pnpm ci:hooks.")
            return
    subprocess.run(["git", "config", "--local", "core.hooksPath", ".githooks"], check=True)
    print("Stock pre-push enabled for this clone.")


if __name__ == "__main__":
    install("--explicit" in sys.argv)
