"""Offline preflight for a developer checkout, an exported commit, or application.yml."""

import argparse
import hashlib
import json
import os
import platform
import re
import subprocess
import sys
from pathlib import Path

RULES = "infrastructure/development"
PYTHON = ".venv/bin/python"
LINT_PATHS = "apps/server services packages/contracts tests infrastructure".split()
PREFIX = "stock-p0-v1-"
RECEIPT = re.compile(PREFIX + r"([0-9a-f]{64})-([0-9a-f]{64})")
SKIP_DIRS = {".git", ".venv", "node_modules", "__pycache__", ".ruff_cache", ".pytest_cache"}
MEDIA = {".pdf", ".mp4", ".png"}


def run(*args):
    print("+", *args, flush=True)
    subprocess.run(args, check=True)


def toolchain():
    versions = [
        platform.system(),
        platform.machine(),
        os.getenv("ImageOS", ""),
        os.getenv("ImageVersion", ""),
    ]
    for tool in ("node", "pnpm", PYTHON, ".venv/bin/ruff", ".venv/bin/pyright"):
        versions.append(subprocess.check_output([tool, "--version"], text=True).strip())
    for package in ("typescript", "prettier", "vite"):
        versions.append(
            json.loads(Path("node_modules", package, "package.json").read_bytes())["version"]
        )
    return json.dumps(versions).encode()


def inputs():
    # Called only in a clean Actions checkout or a fresh git archive, before running tests.
    for root, dirs, names in os.walk("."):
        dirs[:] = sorted(set(dirs) - SKIP_DIRS)
        for name in sorted(names):
            path = Path(root, name)
            if path.suffix not in MEDIA and path.suffix != ".md":
                yield path


def fingerprints(paths, versions):
    python = hashlib.sha256(versions)
    web = python.copy()
    for path in paths:
        # Treat new file types and all configs, lockfiles and CI scripts as shared inputs.
        record = os.fsencode(path) + b"\0" + hashlib.sha256(path.read_bytes()).digest()
        if path.suffix not in {".ts", ".tsx", ".mts", ".mjs", ".css", ".html", ".csv"}:
            python.update(record)
        if path.suffix not in {".py", ".pyi"} or path.is_relative_to(RULES):
            web.update(record)
    return python.hexdigest(), web.hexdigest()


def python_checks():
    run(".venv/bin/ruff", "check", *LINT_PATHS)
    run(".venv/bin/ruff", "format", "--check", *LINT_PATHS)
    run(".venv/bin/pyright")


def desktop_checks():
    run("pnpm", "format:check")
    run("pnpm", "typecheck")
    for page in sorted(Path(RULES).glob("*-page.mjs")):
        run("node", str(page), "--check")


def check(group, key, action, previous, cache):
    if key == previous:
        print(f"{group}: verified on feature/p1-integration ({key[:12]})", flush=True)
        return True
    if cache is None:
        action()
        return False
    # Only one worktree computes a given successful result at a time. Never cache errors.
    import fcntl

    with (cache / f"{group}-{key}").open("a+b") as record:
        fcntl.flock(record, fcntl.LOCK_EX)
        record.seek(0)
        if record.read() == b"ok":
            print(f"{group}: verified in this clone ({key[:12]})", flush=True)
            return True
        action()
        record.truncate(0)
        record.write(b"ok")
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--ci", action="store_true")
    source.add_argument("--cache", type=Path, help="Private git directory for pre-push only")
    args = parser.parse_args()
    os.environ["pnpm_config_verify_deps_before_run"] = "false"
    os.environ["PYRIGHT_PYTHON_IGNORE_WARNINGS"] = "1"
    if not args.ci:  # application.yml already ran this before installing dependencies.
        run(sys.executable, "-I", "tests/integration/test_jammy_inputs.py")
    # These cheap cross-language and runtime checks are never skipped.
    run("node", "--no-warnings", "tests/platform/activity-runtime.mjs")
    run(
        "node",
        "--no-warnings",
        "--input-type=module",
        "-e",
        "await import('./tests/e2e/fixture.ts')",
    )
    run("pnpm", "contracts:check")
    if not args.ci and args.cache is None:
        python_checks()
        desktop_checks()
        return
    py, web = fingerprints(inputs(), toolchain())
    receipt = RECEIPT.fullmatch(os.getenv("STOCK_PREFLIGHT_BASE", "")) if args.ci else None
    py_hit = check("python", py, python_checks, receipt[1] if receipt else None, args.cache)
    web_hit = check("desktop", web, desktop_checks, receipt[2] if receipt else None, args.cache)
    if args.ci:
        name = f"{PREFIX}{py}-{web}"
        (Path(os.environ["RUNNER_TEMP"]) / "stock-preflight.txt").write_text(
            name + "\n", encoding="ascii"
        )
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="ascii") as output:
            print("receipt=" + name, file=output)
            print(f"python_hit={int(py_hit)}", file=output)
            print(f"desktop_hit={int(web_hit)}", file=output)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except OSError as error:
        sys.exit(f"Preflight unavailable: {error}. Check uv sync and pnpm install.")
