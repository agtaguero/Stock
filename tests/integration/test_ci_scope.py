"""Exercise the Git, Actions and Playwright boundaries of selective X11 runs offline."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from infrastructure.development import ci_health
from infrastructure.development import ci_scope as scope
from tests.integration.ci_workflow import application, steps

ROOT = Path(__file__).resolve().parents[2]
UI = "apps/desktop/renderer/"
QUOTE = UI + "quotes/PairPrices.tsx"
PILOT = UI + "pilot/Monthly.tsx"
UNIT = "tests/contracts/daily.test.ts"


@pytest.mark.parametrize(
    ("paths", "expected"),
    [
        ([QUOTE, "tests/e2e/quote-fixture.ts", "tests/e2e/quotes.spec.ts", UNIT], "quotes"),
        ([PILOT, "tests/e2e/pilot19.spec.ts", "docs/ROADMAP.md", "README.md"], "pilot"),
        ([UNIT, "tests/market/test_quotes.py"], "core"),
        (["docs/evidence/p0/empty.png", "tests/platform/README.md"], "core"),
        (["tests/performance/paired_soak.py", "tests/performance/paired-soak.html"], "core"),
        (["tests/performance/desktop.mjs", "tests/e2e/local.spec.ts"], "core"),
        ([PILOT, QUOTE, UNIT], "full"),
        (["CHANGELOG.md"], "core"),
        ([], "full"),
    ],
)
def test_only_one_known_area_may_reduce_checks(paths, expected):
    assert scope.select(paths) == expected


@pytest.mark.parametrize(
    "path",
    [
        UI + "quotes/barFile.ts",
        UI + "quotes/dailyRows.ts",
        UI + "pilot/navigation.ts",
        UI + "stores/selection.ts",
        "apps/desktop/main/window.ts",
        "docs/evidence/p2/cohort-views.csv",
        "docs/evidence/p2/records.jsonl",
        "services/market/quotes.py",
        "packages/contracts/quote.ts",
        "tests/e2e/fixture.ts",
        "tests/e2e/new.spec.ts",
        "tests/e2e/platform.spec.ts",
        "tests/performance/continuous.mjs",
        "tests/performance/linux.mjs",
        "tests/performance/fixtures/cloud-meter.json",
        "tests/platform/jammy-check.sh",
        "infrastructure/packaging/linux.sh",
        ".github/workflows/application.yml",
        "pnpm-lock.yaml",
        "uv.lock",
        "playwright.config.ts",
        QUOTE + "\nREADME.md",
    ],
)
def test_shared_platform_and_unknown_inputs_take_precedence(path):
    assert scope.select([QUOTE, path]) == "full"


def commit(path):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("sample\n")
    scope.git("add", "--all")
    scope.git("commit", "-qm", "fixture")
    return scope.git("rev-parse", "HEAD").strip()


@pytest.fixture
def repo(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    scope.git("init", "-q", "-b", "base")
    scope.git("config", "user.name", "CI")
    scope.git("config", "user.email", "ci@example.invalid")
    scope.git("config", "commit.gpgsign", "false")
    return commit("README.md")


def test_removals_renames_special_modes_and_large_changes(repo):
    head = commit(QUOTE)
    assert scope.compare(repo, head) == "quotes"
    Path(QUOTE).rename(Path(QUOTE).with_name("Other.tsx"))
    renamed = commit(UNIT)
    assert scope.compare(head, renamed) == "full"
    Path(QUOTE).symlink_to("Other.tsx")
    linked = commit("CHANGELOG.md")
    assert scope.compare(renamed, linked) == "full"
    for i in range(65):
        Path(UNIT).with_name(f"case{i}.test.ts").touch()
    assert scope.compare(linked, commit(PILOT)) == "full"


def check_event(event, ref, data, *, sha=None, repo_name=scope.REPO):
    # Use the same command as the workflow. No credentials or Actions API required.
    event_file = Path(".git/event.json")
    event_file.write_text(json.dumps(data))
    output = Path(".git/output")
    output.write_text("")
    env = dict(
        os.environ,
        GITHUB_EVENT_PATH=str(event_file),
        GITHUB_OUTPUT=str(output),
        GITHUB_STEP_SUMMARY=".git/summary",
        GITHUB_EVENT_NAME=event,
        GITHUB_REPOSITORY=repo_name,
        GITHUB_SHA=sha or scope.git("rev-parse", "HEAD").strip(),
        GITHUB_REF=ref,
    )
    subprocess.run([sys.executable, "-I", scope.__file__, "--ci"], env=env, check=True)
    return output.read_text()


def test_push_must_match_the_checked_out_edge(repo):
    ref = "refs/heads/feature/p1-integration"
    data = dict(
        before=repo, after=commit(QUOTE), created=False, forced=False, deleted=False, ref=ref
    )
    assert check_event("push", ref, data) == "selection=quotes\n"
    for field in ("forced", "created", "deleted"):
        assert not check_event("push", ref, {**data, field: True})
    for other in ("refs/heads/main", "refs/heads/release/p1", "refs/tags/v1"):
        assert not check_event("push", other, dict(data, ref=other))
    assert not check_event("workflow_dispatch", ref, data)
    assert not check_event("push", ref, data, sha=repo)
    assert not check_event("push", ref, data, repo_name="another/Stock")
    assert not check_event("push", ref, {})
    assert check_event("push", ref, dict(data, after=commit(UNIT))) == "selection=quotes\n"
    head = commit("tests/performance/summary.py")
    assert check_event("push", ref, dict(data, after=head)) == "selection=quotes\n"
    assert not check_event("push", ref, dict(data, after=commit("CHANGELOG.md")))
    commit("tests/platform/jammy-check.sh")
    # A safe last commit must not obscure a platform change earlier in this push.
    assert not check_event("push", ref, dict(data, before=head, after=commit("docs/page.md")))


def test_pr_uses_the_whole_merge_and_rejects_foreign_or_missing_parents(repo):
    scope.git("switch", "-qc", "topic")
    commit(PILOT)
    head = commit(UNIT)
    scope.git("switch", "-q", "base")
    base = commit("main.py")
    scope.git("merge", "--no-ff", "-qm", "merge", "topic")
    ref = "refs/pull/9/merge"
    origin = {"full_name": scope.REPO}
    pr = dict(
        base=dict(sha=base, repo=origin, ref="feature/p1-integration"),
        head=dict(sha=head, repo=origin, ref="topic"),
    )
    data = {"number": 9, "pull_request": pr}
    assert check_event("pull_request", ref, data) == "selection=pilot\n"
    assert not check_event("pull_request", "refs/pull/10/merge", data)
    for key, field, value in (
        ("base", "ref", "main"),
        ("base", "ref", "release/p1"),
        ("head", "ref", "release/p1"),
        ("head", "ref", "main"),
        ("head", "repo", {"full_name": "another/Stock"}),
        ("base", "sha", repo),
        ("head", "sha", repo),
    ):
        changed = {**pr, key: {**pr[key], field: value}}
        assert not check_event("pull_request", ref, dict(data, pull_request=changed))
    Path(".git/shallow").write_text(scope.git("rev-parse", "HEAD"))
    assert not check_event("pull_request", ref, data)


def specs(mode):
    args = [*scope.arguments(mode), "--list", "--reporter=json"]
    report = json.loads(subprocess.check_output(args, cwd=ROOT, timeout=60))
    assert not report["errors"]

    def cases(suite):
        yield from suite["specs"]
        for group in suite.get("suites", []):
            yield from cases(group)

    return {s["id"]: s for suite in report["suites"] for s in cases(suite)}


def test_actual_playwright_selection_preserves_all_other_suites_and_smoke():
    assert scope.arguments("unknown") == scope.arguments(None) == scope.arguments("full")
    full = specs("full")
    for file in ("pilot19.spec.ts", "quotes.spec.ts"):
        tagged = [s for s in full.values() if s["file"] == file and "ci-core" in s["tags"]]
        assert len(tagged) >= 4
    for mode, reduced in (
        ("quotes", {"pilot19.spec.ts"}),
        ("pilot", {"quotes.spec.ts"}),
        ("core", {"quotes.spec.ts", "pilot19.spec.ts"}),
    ):
        expected = {
            k for k, s in full.items() if s["file"] not in reduced or "ci-core" in s["tags"]
        }
        assert set(specs(mode)) == expected < set(full)


def test_selected_run_propagates_the_first_failure_without_a_retry(monkeypatch):
    calls = []

    def fail(args):
        calls.append(args)
        return 17

    monkeypatch.setattr(sys, "argv", ["ci_scope.py", "--run"])
    monkeypatch.setenv("STOCK_X11_SCOPE", "pilot")
    monkeypatch.setattr(subprocess, "call", fail)
    assert scope.main() == 17
    assert calls == [scope.arguments("pilot")]


def test_x11_routing_is_exclusive_and_keeps_first_failure_evidence():
    build = application()["jobs"]["build"]
    assert build["outputs"]["x11"] == "${{ steps.scope.outputs.selection }}"
    depth = build["steps"][0]["with"]["fetch-depth"]
    assert "github.event_name == 'pull_request' && 2" in depth
    assert "startsWith(github.ref, 'refs/heads/feature/') && 4 || 1" in depth
    assert build["steps"][1]["run"] == "python3 -I infrastructure/development/ci_scope.py --ci"
    for job in ("build", "noble"):
        items = {s["id"]: s for s in steps(job) if "id" in s}
        full, selected = items["desktop"], items["scoped"]
        assert [full["name"], selected["name"]] == list(ci_health.X11.values())
        marker = "steps.scope.outputs.selection" if job == "build" else "needs.build.outputs.x11"
        prefix = "github.event_name == 'pull_request' && " if job == "build" else ""
        assert full["if"] == prefix + marker + " == ''"
        assert selected["if"] == prefix + marker + " != ''"
        assert selected["env"]["STOCK_X11_SCOPE"] == "${{ " + marker + " }}"
        assert selected["run"].endswith("python3 -I infrastructure/development/ci_scope.py --run")
        assert full["run"].endswith("pnpm test:e2e --max-failures=1")
        for s in (full, selected):
            assert not s.get("continue-on-error")
            assert s["env"]["STOCK_CI_E2E"] == "x11"
            assert f"steps.{s['id']}.outcome == 'failure'" in items["evidence"]["if"]
    assert "STOCK_X11_SCOPE" not in str(steps("jammy"))
    assert "--max-failures=1" in scope.arguments("core")
