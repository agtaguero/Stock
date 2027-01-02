"""Exercise workflow history and the release boundaries with synthetic Actions metadata."""

import json
from pathlib import Path

import pytest

from infrastructure.development import ci_health as health

ROOT = Path(__file__).resolve().parents[2]


def run(number=8, **changes):
    return {
        "id": number,
        "path": health.WORKFLOW,
        "repository": {"full_name": health.REPO},
        "head_sha": "a" * 40,
        "event": "workflow_dispatch",
        "created_at": "2027-01-02T00:00:00Z",
        "status": "completed",
        "run_attempt": 1,
        "conclusion": "success",
        **changes,
    }


def job(name, start, finish, result="success", attempt=1, steps=()):
    return {
        "name": name,
        "run_id": 8,
        "head_sha": "a" * 40,
        "run_attempt": attempt,
        "conclusion": result,
        "started_at": f"2027-01-02T00:{start:02}:00Z",
        "completed_at": f"2027-01-02T00:{finish:02}:00Z",
        "steps": [{"name": title, "conclusion": status} for title, status in steps],
    }


def inspect(meta, *jobs):
    return health.inspect_run(meta, {"total_count": len(jobs), "jobs": jobs})


def test_rerun_keeps_original_failure_and_counts_copied_jobs_once():
    common = job("offline", 1, 11)
    row = inspect(
        run(run_attempt=2),
        common,
        job(
            "jammy",
            12,
            30,
            "failure",
            steps=[("普通用户在 X11 和 Wayland 下运行安装版", "failure")],
        ),
        job("jammy", 33, 54, attempt=2),
        {**common, "run_attempt": 2, "id": 99},
    )
    assert row["first"] == "failure" and row["recovered"] and row["reruns"] == 1
    assert row["stage"] == "桌面交互"
    assert row["runner_seconds"] == (10 + 18 + 21) * 60
    assert row["seconds"] is None
    assert "runs/8/attempts/1" in "\n".join(health.markdown(health.report([row], 0)))


def test_trigger_breakdown_missing_cancelled_and_elapsed_time():
    ok = inspect(run(), job("offline", 2, 6), job("jammy", 7, 18))
    slow = inspect(run(event="push"), job("offline", 2, 30))
    cancelled = inspect(
        run(conclusion="cancelled"), {**job("offline", 1, 2, "cancelled"), "runner_id": 7}
    )
    failed = inspect(run(conclusion="failure"), job("offline", 2, 6, "failure"))
    data = health.report([ok, slow, cancelled, failed], 1)
    assert data["total"]["pass_rate"] == 66.7 and data["total"]["cancelled"] == 1
    assert data["events"]["推送"]["pass_rate"] == 100
    assert data["events"]["手动"]["pass_rate"] == 50
    assert data["total"]["median_s"] == 24 * 60 and data["total"]["p90_s"] == 30 * 60
    assert data["missing"] == 1
    assert health.metrics([cancelled])["pass_rate"] is None
    assert health.metrics([])["p90_s"] is None


def test_cancelled_unassigned_guest_has_no_time_but_host_still_counts():
    host = {**job("offline", 1, 5, "cancelled"), "runner_id": 7}
    guest = {**job("jammy", 5, 5, "cancelled"), "started_at": "2027-01-02T00:05:01Z"}
    row = inspect(run(conclusion="cancelled"), host, guest)
    assert row["runner_seconds"] == 240
    assert health.metrics([row])["cancelled"] == 1
    with pytest.raises(ValueError):
        inspect(run(), {**guest, "conclusion": "success"})


def test_marker_denominator_excludes_old_workflows_and_unqueried_receipts():
    checked = [(health.BASELINE, "success"), (health.PREFLIGHT, "success")]
    markers = [(health.MARKERS[0], "success"), (health.MARKERS[1], "skipped")]
    rows = [
        inspect(run(), job("offline", 0, 1, steps=steps))
        for steps in (
            checked,
            markers,
            checked + markers,
            checked + [(s, "skipped") for s in health.MARKERS],
        )
    ]
    data = health.report(rows, 0)
    assert (data["eligible"], data["python_hits"], data["desktop_hits"]) == (2, 1, 0)


@pytest.mark.parametrize("problem", ["api", "truncated", "wrong_sha", "missing_first", "fork"])
def test_unknown_history_never_counts_as_green(monkeypatch, problem):
    def api(path):
        if path == "workflows/application.yml/runs?status=completed&per_page=2":
            return {
                "workflow_runs": [
                    run(repository={"full_name": "other/repo"}) if problem == "fork" else run()
                ]
            }
        assert path == "runs/8/jobs?filter=all&per_page=100"
        assert problem != "fork"
        if problem == "api":
            raise OSError("unavailable")
        j = job("offline", 0, 10)
        if problem == "wrong_sha":
            j["head_sha"] = "b" * 40
        if problem == "missing_first":
            j["run_attempt"] = 2
        return {"jobs": [j], "total_count": 2 if problem == "truncated" else 1}

    monkeypatch.setattr(health, "api", api)
    assert health.history(2) == ([], 1)


def test_step_titles_never_flow_into_markdown_or_json():
    value = "24.04 已安装应用手动核对 fake-secret ](invalid)"
    row = inspect(
        run(conclusion="failure"), job("offline", 0, 1, "failure", steps=[(value, "failure")])
    )
    assert row["stage"] == "行情验证"
    data = health.report([row], 0)
    assert "fake-secret" not in json.dumps(data) + "\n".join(health.markdown(data))


def test_diagnostics_are_bounded_and_separate_from_release_checks():
    workflow = (ROOT / health.WORKFLOW).read_text()
    for marker in (*health.MARKERS, health.BASELINE, health.PREFLIGHT):
        assert workflow.count(f"- name: {marker}\n") == 1
    assert workflow.count("STOCK_CI_E2E:") == 2
    assert "github.event_name == 'workflow_dispatch' && inputs.report_health" in workflow
    assert 'ci_health.py >> "$GITHUB_STEP_SUMMARY"' in workflow
    assert "default: false" in workflow.split("report_health:\n")[1].split("permissions:")[0]
    assert "actions: write" not in workflow
    assert (
        workflow.count(
            "name: stock-ui-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.job }}"
        )
        == 2
    )
    for section in workflow.split("  jammy:\n"):
        export = section.split("- name: 整理脱敏桌面首败记录")[1]
        assert "if: failure() && (steps." in export
        assert "steps.evidence.outputs.folder }}/failure.json" in export
        assert "steps.evidence.outputs.folder }}/window.svg" in export
        assert "retention-days: 3" in export
        assert "test-results/" not in export
    assert workflow.rindex("ci-evidence.mjs export") < workflow.index("jammy-vm.sh stop")
    assert "retries: 0" in (ROOT / "playwright.config.ts").read_text()
