"""Exercise the same checks as Git, without a network, GitHub token or real remote."""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from infrastructure.development import preflight as gate
from infrastructure.development import preflight_source as source
from tests.integration.ci_workflow import application, steps

ROOT = Path(__file__).resolve().parents[2]
TOOLS = Path("infrastructure/development")
PROOF = gate.PREFIX + "a" * 64 + "-" + "b" * 64


@pytest.mark.parametrize(
    ("filename", "changed"),
    [
        ("README.md", (False, False)),
        ("services/example.py", (True, False)),
        ("tests/e2e/sample.ts", (False, True)),
        ("docs/evidence/p2/trial.html", (False, True)),
        ("apps/desktop/usage.css", (False, True)),
        ("pnpm-lock.yaml", (True, True)),
        ("uv.lock", (True, True)),
        (".github/workflows/application.yml", (True, True)),
        ("infrastructure/development/preflight.py", (True, True)),
    ],
)
def test_independent_inputs(tmp_path, monkeypatch, filename, changed):
    monkeypatch.chdir(tmp_path)
    path = Path(filename)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"old")
    old = gate.fingerprints(gate.inputs(), b"tools")
    path.write_bytes(b"new")
    new = gate.fingerprints(gate.inputs(), b"tools")
    assert tuple(a != b for a, b in zip(old, new, strict=True)) == changed
    assert all(a != b for a, b in zip(new, gate.fingerprints(gate.inputs(), b"v2"), strict=True))


def test_failure_never_warms_another_branch(tmp_path):
    calls = []

    def action():
        calls.append(True)
        if len(calls) == 1:
            raise subprocess.CalledProcessError(1, "stub")

    with pytest.raises(subprocess.CalledProcessError):
        gate.check("python", "same", action, None, tmp_path)
    gate.check("python", "same", action, None, tmp_path)
    gate.check("python", "same", action, None, tmp_path)
    assert len(calls) == 2
    gate.check("python", "new", action, "same", None)
    gate.check("python", "new", action, "new", None)
    assert len(calls) == 3


@pytest.mark.parametrize(
    ("change", "rerun_python", "rerun_desktop"),
    [
        ("readme", False, False),
        ("rename_python", True, False),
        ("edit_desktop", False, True),
        ("both", True, True),
        ("missing", True, True),
        ("truncated", True, True),
    ],
)
def test_reuse_uses_the_actual_snapshot(
    tmp_path: Path, monkeypatch, change: str, rerun_python: bool, rerun_desktop: bool
) -> None:
    # Keep runner outputs outside the checkout, exactly as in Actions. Only stub
    # tool discovery and the external programs, never the two fingerprints.
    root = tmp_path / "checkout"
    root.mkdir()
    monkeypatch.chdir(root)
    for path in ("tests/integration", "tests/platform", str(TOOLS)):
        Path(path).mkdir(parents=True)
    python = Path("tests/integration/example.py")
    desktop = Path("tests/platform/example.test.mjs")
    python.write_text("value = 1\n")
    desktop.write_text("export const value = 1\n")
    (TOOLS / "example-page.mjs").touch()
    versions = b"same tools"
    initial = gate.PREFIX + "-".join(gate.fingerprints(gate.inputs(), versions))
    if change == "readme":
        Path("README.md").write_text("Notes")
    if change in {"rename_python", "both"}:
        python.rename(python.with_name("renamed.py"))
    if change in {"edit_desktop", "both"}:
        desktop.write_text("export const value = 2\n")
    baseline = {"missing": "", "truncated": initial[:-1]}.get(change, initial)
    current = gate.PREFIX + "-".join(gate.fingerprints(gate.inputs(), versions))
    output = tmp_path / "output"
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))
    monkeypatch.setenv("STOCK_PREFLIGHT_BASE", baseline)
    monkeypatch.setattr(sys, "argv", ["preflight", "--ci"])
    monkeypatch.setattr(gate, "toolchain", lambda: versions)
    calls = []
    monkeypatch.setattr(gate, "run", lambda *args: calls.append(args))
    gate.main()
    expected = [
        ("node", "--no-warnings", "tests/platform/activity-runtime.mjs"),
        (
            "node",
            "--no-warnings",
            "--input-type=module",
            "-e",
            "await import('./tests/e2e/fixture.ts')",
        ),
        ("pnpm", "contracts:check"),
    ]
    if rerun_python:
        expected.extend(
            [
                (".venv/bin/ruff", "check", *gate.LINT_PATHS),
                (".venv/bin/ruff", "format", "--check", *gate.LINT_PATHS),
                (".venv/bin/pyright",),
            ]
        )
    if rerun_desktop:
        expected.extend(
            [
                ("pnpm", "format:check"),
                ("pnpm", "typecheck"),
                ("node", str(TOOLS / "example-page.mjs"), "--check"),
            ]
        )
    assert calls == expected
    assert output.read_text().splitlines() == [
        f"receipt={current}",
        f"python_hit={int(not rerun_python)}",
        f"desktop_hit={int(not rerun_desktop)}",
    ]
    assert (tmp_path / "stock-preflight.txt").read_text() == current + "\n"


def test_failed_runtime_check_with_two_matches_never_emits_a_receipt(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.chdir(tmp_path)
    output = tmp_path / "out"
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))
    monkeypatch.setenv("STOCK_PREFLIGHT_BASE", PROOF)
    monkeypatch.setattr(sys, "argv", ["preflight", "--ci"])
    monkeypatch.setattr(gate, "toolchain", lambda: b"test")
    monkeypatch.setattr(gate, "fingerprints", lambda *_: ("a" * 64, "b" * 64))

    def run(*cmd):
        if cmd == ("pnpm", "contracts:check"):
            raise subprocess.CalledProcessError(1, cmd)

    monkeypatch.setattr(gate, "run", run)
    with pytest.raises(subprocess.CalledProcessError):
        gate.main()
    assert not output.exists()
    assert not (tmp_path / "stock-preflight.txt").exists()


@pytest.mark.parametrize(
    "bad",
    [
        "",
        "fork",
        "tag",
        "pull_request",
        "failed",
        "old",
        "mismatch",
        "other_branch",
        "other_run",
        "duplicate",
        "empty",
        "invalid",
        "incomplete",
        "timeout",
    ],
)
def test_only_successful_integration_receipts(tmp_path, monkeypatch, bad):
    run = dict(
        id=17,
        path=".github/workflows/application.yml",
        head_sha="a" * 40,
        head_branch=source.BASE,
        event="push",
        status="completed",
        conclusion="success",
        repository={"full_name": source.REPO},
        head_repository={"full_name": source.REPO},
    )
    artifact_run = dict(run)
    artifact = dict(name=PROOF, expired=False, workflow_run=artifact_run)
    if bad == "fork":
        run["head_repository"] = {"full_name": "another/Stock"}
    if bad == "tag":
        run["head_branch"] = "v1"
    if bad == "pull_request":
        run["event"] = "pull_request"
    if bad == "failed":
        run["conclusion"] = "failure"
    if bad == "old":
        artifact["expired"] = True
    if bad == "mismatch":
        artifact_run["head_sha"] = "9" * 40
    if bad == "other_branch":
        artifact_run["head_branch"] = "feature/another"
    if bad == "other_run":
        artifact_run["id"] = 18
    if bad == "invalid":
        artifact["name"] = PROOF + "\nother=1"

    def api(path):
        if bad == "timeout":
            raise subprocess.TimeoutExpired("gh", 8)
        if bad == "incomplete":
            return {}
        if path.startswith("workflows/application.yml/runs?"):
            return {"workflow_runs": [run]}
        assert path == "runs/17/artifacts?per_page=100"
        if bad == "duplicate":
            return {"artifacts": [artifact, dict(artifact, name=PROOF.replace("a", "c"))]}
        return {"artifacts": [] if bad == "empty" else [artifact]}

    output = tmp_path / "out"
    output.touch()
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setattr(source, "api", api)
    source.main()
    assert output.read_text() == ("" if bad else "receipt=" + PROOF + "\n")


@pytest.fixture
def checkout(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    for name in ("CI", "GITHUB_ACTIONS", "GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"):
        monkeypatch.delenv(name, raising=False)
    git("init", "-q", "-b", "test")
    git("config", "user.email", "ci@example.invalid")
    git("config", "user.name", "Stock CI")
    TOOLS.mkdir(parents=True)
    Path(".githooks").mkdir()
    for name in (TOOLS / "install_hooks.py", TOOLS / "pre_push.py", Path(".githooks/pre-push")):
        shutil.copy2(ROOT / name, name)
    return tmp_path


def git(*args, check=True):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=check)


def install():
    subprocess.run([sys.executable, "-I", str(TOOLS / "install_hooks.py")], check=True)


def test_preserve_existing_hooks_and_shared_checkouts(checkout, monkeypatch):
    monkeypatch.setenv("CI", "true")
    install()
    monkeypatch.delenv("CI")
    assert git("config", "--local", "--get", "core.hooksPath", check=False).returncode == 1
    hook = Path(".git/hooks/pre-push")
    hook.write_text("keep")
    install()
    assert hook.read_text() == "keep"
    assert git("config", "--local", "--get", "core.hooksPath", check=False).returncode == 1
    hook.unlink()
    git("config", "--local", "core.hooksPath", "custom")
    install()
    assert git("config", "--get", "core.hooksPath").stdout.strip() == "custom"
    git("config", "--local", "--unset", "core.hooksPath")
    git("commit", "--allow-empty", "-qm", "test")
    git("worktree", "add", "-q", "--detach", "second")
    install()
    assert git("config", "--local", "--get", "core.hooksPath", check=False).returncode == 1


def test_push_validates_commits_not_dirty_files_or_deletions(checkout, monkeypatch):
    record = checkout / "checked"
    monkeypatch.setenv("CHECKED", str(record))
    git("init", "--bare", "-q", "remote.git")
    install()
    install()
    assert git("config", "--get", "core.hooksPath").stdout.strip() == ".githooks"
    for dep in ("node_modules", ".venv"):
        Path(dep).mkdir()
    for lock in ("pnpm-lock.yaml", "pnpm-workspace.yaml", "uv.lock"):
        Path(lock).touch()
    (TOOLS / "preflight.py").write_text(
        "import os,sys\nfrom pathlib import Path\n"
        "value = Path('sample').read_text()\n"
        "with Path(os.environ['CHECKED']).open('a') as f: print(value, file=f)\n"
        "sys.exit(1 if value == 'bad' else 0)\n"
    )
    sample = Path("sample")
    sample.write_text("good")
    git(
        "add",
        "sample",
        ".githooks",
        "infrastructure",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        "uv.lock",
    )
    git("commit", "-qm", "good")
    git("tag", "-a", "v1", "-m", "annotated")
    sample.write_text("bad")
    git("commit", "-qam", "bad")
    sample.write_text("uncommitted fix")
    assert git("push", "remote.git", "HEAD:refs/heads/broken", check=False).returncode != 0
    assert git("ls-remote", "remote.git").stdout == ""
    git("push", "remote.git", "HEAD^:refs/heads/good", "refs/tags/v1")
    git("push", "remote.git", ":refs/heads/good")
    assert sample.read_text() == "uncommitted fix"
    assert record.read_text().splitlines() == ["bad", "good"]


def test_keep_ubuntu_release_jobs_and_fail_before_installation():
    jobs = application()["jobs"]
    workflow = "\n".join(s.get("run", "") for s in steps("build"))
    order = [
        "tests/integration/test_jammy_inputs.py",
        "pnpm install --frozen-lockfile",
        "preflight.py --ci",
        "ubuntu-dependencies.sh",
        "pnpm exec install-electron",
        ".venv/bin/pytest -q",
        "tests/platform/desktop-archive.test.mjs",
        "pnpm dist:linux",
        "dpkg-deb -x",
        "node tests/platform/desktop-archive.mjs",
        "infrastructure/packaging/preview.py",
    ]
    offsets = [workflow.index(s) for s in order]
    assert offsets == sorted(offsets)
    baseline = next(s["if"] for s in steps("build") if s.get("id") == "baseline")
    assert (
        "github.ref != 'refs/heads/feature/p1-integration' && !inputs.installed_upgrade" in baseline
    )
    assert "startsWith(github.ref, 'refs/heads/feature/')" in baseline
    assert jobs["build"]["runs-on"] == jobs["noble"]["runs-on"] == "ubuntu-24.04"
    assert jobs["noble"]["needs"] == jobs["jammy"]["needs"] == "build"
    assert all("sudo apt-get install" not in s.get("run", "") for s in steps("build"))
    assert "ubuntu-package.sh release 24.04" in next(
        s["run"] for s in steps("noble") if s.get("id") == "install"
    )
    assert "jammy-vm.sh start" in next(s["run"] for s in steps("jammy") if s.get("id") == "boot")
    offline = (ROOT / ".github/workflows/offline-pages.yml").read_text()
    assert offline.index("pnpm typecheck") < offline.index("apt-get") < offline.index("p2-book.mjs")


@pytest.mark.parametrize(
    ("module", "report", "inputs"),
    [
        ("inputs_page", "performance.html", "performance/batch*/*"),
        ("role_page", "performance/process-split.html", "performance/processes*/*"),
    ],
)
def test_replay_from_raw_records_before_setup(module: str, report: str, inputs: str) -> None:
    workflow = (ROOT / ".github/workflows/offline-pages.yml").read_text()
    command = f"python3.12 -EBS -m tests.performance.{module}"
    assert (
        workflow.index("actions/checkout@")
        < workflow.index(command + "\n")
        < workflow.index("actions/setup-node@")
    )
    assert f"'tests/performance/{module}.py'" in workflow
    assert f"'docs/evidence/p19/{report}'" in workflow
    assert f"'docs/evidence/p19/{inputs}'" in workflow
    # No site-packages or PYTHONPATH. Stale pages must fail rather than being regenerated.
    output = subprocess.check_output(
        [sys.executable, "-EBS", "-m", f"tests.performance.{module}"], cwd=ROOT, text=True
    )
    target = ROOT / "docs/evidence/p19" / report
    assert output.strip() == f"{target.name} {target.stat().st_size}"


def test_startup_replay_survives_deleting_merged_branches() -> None:
    source = (ROOT / ".github/workflows/measure-startup.yml").read_text()
    candidate = source.split("path: candidate\n")[1].split("persist-credentials:")[0]
    for option, revision in {
        "feature/p19-startup": "c779c76d6ac92b99cc44c7e3f5cec3a5a03feb31",
        "feature/p19-patch": "1e093f2098e73bb96146f068ab2f70f694267177",
    }.items():
        assert f"inputs.source == '{option}' && '{revision}'" in candidate
    assert "'refs/heads/feature/p1-integration'" in candidate
    assert "ref: ${{ inputs.source }}" not in candidate
