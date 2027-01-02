"""Test the real, expanded application workflow without running installers or network jobs."""

import hashlib
import re
import subprocess

import pytest

from infrastructure.releases import ubuntu
from tests.integration.ci_workflow import application, steps

LIVE = ("market_noble", "market_jammy")
SYSTEMS = ("noble", "jammy")
SHA = "a" * 40
TAG = "v1.0.0-alpha.1.p1.9.11"


def named(job, name):
    (step,) = [s for s in steps(job) if s.get("name") == name]
    return step


def test_build_once_and_use_the_current_run_before_installing():
    jobs = application()["jobs"]
    assert set(jobs) == {"build", *SYSTEMS, *LIVE}
    assert "needs" not in jobs["build"]
    assert jobs["build"]["permissions"] == {"contents": "read", "actions": "read"}
    assert application()["permissions"] == {"contents": "read"}
    assert jobs["build"]["name"] == (
        "${{ github.event_name == 'pull_request' && 'offline' || '构建 Ubuntu 试用包' }}"
    )
    assert "pnpm dist:linux" in named("build", "桌面单测与安装包")["run"]
    assert sum("pnpm dist:linux" in s.get("run", "") for j in jobs for s in steps(j)) == 1
    assert (
        named("build", "外部变更仅解包至测试工作区")["if"] == "github.event_name == 'pull_request'"
    )
    upload = named("build", ubuntu.UPLOAD)
    assert upload["if"] == "github.event_name != 'pull_request'"
    assert upload["with"]["path"] == "build/preview/"
    assert jobs["noble"]["needs"] == jobs["jammy"]["needs"] == "build"
    for system in SYSTEMS:
        assert jobs[system]["if"] == "github.event_name != 'pull_request'"
    for job in (*SYSTEMS, *LIVE):
        items = steps(job)
        (download,) = [
            s for s in items if s.get("uses", "").startswith("actions/download-artifact@")
        ]
        assert download["with"] == {
            "name": upload["with"]["name"],
            "path": "release",
            "digest-mismatch": "error",
        }
        verify = named(job, ubuntu.CHECK_KIT)
        assert verify["env"]["MANIFEST"] == "${{ needs.build.outputs.manifest }}"
        install = next(s for s in items if s.get("id") == "install")
        assert items.index(download) < items.index(verify) < items.index(install)
        assert not any(s.get("continue-on-error") for s in (download, verify, install))
    for step in steps("build"):
        if (
            step.get("if") == "github.event_name == 'pull_request'"
            and "dpkg-deb" not in step["run"]
        ):
            assert named("noble", step["name"])["run"] == step["run"]


@pytest.mark.parametrize("change", ["none", "commit", "manifest", "blank", "contents"])
def test_manifest_gate_rejects_mutation_before_install(tmp_path, change):
    release = tmp_path / "release"
    release.mkdir()
    readme = release / "README.txt"
    readme.write_text(SHA)
    manifest = release / "SHA256SUMS"
    manifest.write_text(hashlib.sha256(readme.read_bytes()).hexdigest() + "  README.txt\n")
    digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
    if change == "contents":
        readme.write_text(SHA + " altered")
    if change == "manifest":
        manifest.write_text(manifest.read_text() * 2)
    result = subprocess.run(
        ["bash", "-eo", "pipefail", "-c", named("noble", ubuntu.CHECK_KIT)["run"]],
        cwd=tmp_path,
        env={
            "GITHUB_SHA": "b" * 40 if change == "commit" else SHA,
            "MANIFEST": "" if change == "blank" else digest,
        },
        capture_output=True,
    )
    assert (result.returncode == 0) == (change == "none")


def test_live_checks_remain_manual_sequential_and_isolated():
    jobs = application()["jobs"]
    inputs = application()["on"]["workflow_dispatch"]["inputs"]
    samples = {k for k in inputs if k.startswith("sample_")}
    assert len(samples) == 17 and all(inputs[k]["default"] is False for k in samples)
    first, second = (jobs[name] for name in LIVE)
    assert first["needs"] == ["build", "noble", "jammy"]
    assert second["needs"] == ["build", "market_noble"]
    assert first["if"].startswith(
        "github.repository == 'agtaguero/Stock' && github.event_name == 'workflow_dispatch' && ("
    )
    assert set(re.findall(r"inputs\.(\w+)", first["if"])) == samples
    assert (
        second["if"]
        == "github.event_name == 'workflow_dispatch' && needs.market_noble.result == 'success'"
    )
    for job in ("build", *SYSTEMS):
        for s in steps(job):
            assert "inputs.sample_" not in str(s)
            assert not re.search(r"-live\.mjs|sample_window\.py", s.get("run", ""))
    for job, system in zip(LIVE, SYSTEMS, strict=True):
        assert jobs[job]["runs-on"] == jobs[system]["runs-on"]
        items = steps(job)
        assert not any("upload-artifact" in s.get("uses", "") for s in items)
        assert all("STOCK_CI_E2E" not in str(s) and "GH_TOKEN" not in str(s) for s in items)
        queries = [s for s in items if "inputs.sample_" in s.get("if", "")]
        assert len(queries) == 16  # Quote and history share the same installed session.
        assert all(
            s["if"].startswith("github.event_name == 'workflow_dispatch' && ") for s in queries
        )
        assert not any(s.get("continue-on-error") for s in queries)
        assert set(re.findall(r"inputs\.(sample_\w+)", str(queries))) == samples
        assert "inputs.sample_long && !inputs.sample_basis" in str(queries)
        assert "inputs.sample_quote && 'both' || 'history'" in queries[0]["env"]["MODE"]
        assert items.index(next(s for s in items if s.get("id") == "install")) < items.index(
            queries[0]
        )
        assert all(s["if"].startswith("always()") for s in items if "卸载" in s.get("name", ""))
    assert steps("market_jammy")[-1] == steps("jammy")[-1]


@pytest.mark.parametrize("vm", [False, True])
def test_release_accepts_actual_step_names_only_in_their_own_jobs(vm):
    # Synthetic successful candidate with all required options; execute no workflow commands.
    run = dict(
        id=5,
        head_repository={"full_name": ubuntu.REPO},
        head_sha=SHA,
        path=".github/workflows/application.yml",
        event="workflow_dispatch",
        status="completed",
        conclusion="success",
    )
    names = {
        "build": ubuntu.BUILD_JOB,
        "noble": ubuntu.INSTALL["ubuntu-24.04"],
        "jammy": ubuntu.VM_JOB if vm else ubuntu.INSTALL["ubuntu-22.04"],
        "market_noble": ubuntu.MARKET["ubuntu-24.04"],
        "market_jammy": ubuntu.MARKET["ubuntu-22.04"],
    }
    jobs = []
    for key, name in names.items():
        assert name in application()["jobs"][key]["name"]
        runner = "ubuntu-22.04" if not vm and key.endswith("jammy") else "ubuntu-24.04"
        results = []
        for step in steps(key):
            title = step.get("name", "")
            if "inputs.sample_history" in title:
                assert "inputs.sample_history && inputs.sample_quote && '" in title
                title = title.split("'")[1]
            if not title or step.get("if", "").startswith("github.event_name == 'pull_request'"):
                continue
            if step.get("id") in {"scope", "scoped"}:
                results.append(dict(name=title, conclusion="skipped"))
                continue
            if not vm and (
                "STOCK_JAMMY_VM" in step.get("if", "") or "steps.boot" in step.get("if", "")
            ):
                continue
            results.append(dict(name=title, conclusion="success"))
        jobs.append(
            dict(
                name=name,
                labels=[runner],
                steps=results,
                run_id=5,
                head_sha=SHA,
                conclusion="success",
            )
        )
    artifacts = [
        dict(
            name=f"guanchao-{key}-{SHA}",
            workflow_run={"id": 5, "head_sha": SHA},
            expired=False,
            digest="sha256:" + "c" * 64,
        )
        for key in (["ubuntu-amd64", "jammy"] if vm else ["ubuntu-amd64"])
    ]

    def validate():
        return ubuntu.validate_run(5, SHA, run, jobs, artifacts, tag=TAG)

    assert validate() == (artifacts[0], artifacts[1] if vm else None)
    # 16 inputs make 15 steps. A combined query must be distinguishable from history alone.
    for job, system in zip(jobs[3:], ubuntu.MARKET, strict=True):
        expected = ubuntu.market_checks(system, 11)
        assert len(expected) == 15
        assert expected <= {step["name"] for step in job["steps"]}
    # A green scoped run cannot substitute for the complete 24.04 release step.
    desktop = {s["name"]: s for s in jobs[1]["steps"]}
    full = desktop["验证桌面、回看、数据中心与独立服务"]
    scoped = desktop["验证桌面、按改动范围运行 X11 回归"]
    full["conclusion"], scoped["conclusion"] = "skipped", "success"
    with pytest.raises(ValueError):
        validate()
    full["conclusion"], scoped["conclusion"] = "success", "skipped"
    for index, title in [
        (0, ubuntu.UPLOAD),
        (1, "逐文件核对桌面包与刚构建的资源"),
        (2, "22.04 从 P1.9.10 升级并用原备份回退"),
        (3, "24.04 已安装应用手动核对沪市示例、日线表与历史量额"),
        (4, "22.04 安装版核对千日行情与三对相邻开市日"),
    ]:
        source = jobs[index]["steps"]
        target = jobs[(index + 1) % len(jobs)]["steps"]
        target.append(source.pop(next(i for i, s in enumerate(source) if s["name"] == title)))
        with pytest.raises(ValueError):
            validate()
        source.append(target.pop())
