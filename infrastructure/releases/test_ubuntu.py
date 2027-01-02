"""No network access, credentials, installed applications or writes to GitHub."""

import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import ubuntu

COMMIT = "c" * 40
TAG = "v1.0.0-alpha.1.p1.7.1"


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.run = {
            "id": 123,
            "head_repository": {"full_name": ubuntu.REPO},
            "head_sha": COMMIT,
            "path": ".github/workflows/application.yml",
            "event": "push",
            "status": "completed",
            "conclusion": "success",
        }
        self.jobs = [
            {
                "run_id": 123,
                "labels": [system],
                "head_sha": COMMIT,
                "conclusion": "success",
                "steps": [{"name": name, "conclusion": "success"} for name in required],
            }
            for system, required in ubuntu.REQUIRED.items()
        ]
        self.asset = {
            "name": "guanchao-ubuntu-amd64-" + COMMIT,
            "expired": False,
            "workflow_run": {"id": 123, "head_sha": COMMIT},
            "digest": "sha256:" + "1" * 64,
        }
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def check(self, tag=TAG):
        return ubuntu.validate_run(123, COMMIT, self.run, self.jobs, [self.asset], tag=tag)

    def parallel_fixture(self):
        def passed(names):
            return [{"name": name, "conclusion": "success"} for name in names]

        noble, jammy = self.jobs
        for job, system in zip((noble, jammy), ubuntu.INSTALL, strict=True):
            job["name"] = ubuntu.INSTALL[system]
            job["steps"] = passed(
                (ubuntu.REQUIRED[system] - {ubuntu.UPLOAD}) | ubuntu.INSTALL_STEPS[system]
            )
        noble["steps"].extend(
            passed(
                {
                    "核对安装目录中的原始归档并从同一提交复算资源",
                    "逐文件核对桌面包与刚构建的资源",
                    "进程暂停后核验授权、恢复、过期和迟到回执",
                }
            )
        )
        self.jobs.append(noble | {"name": ubuntu.BUILD_JOB, "steps": passed(ubuntu.BUILD_STEPS)})
        self.jobs.extend(
            {"name": name, "conclusion": "skipped", "steps": [], "labels": []}
            for name in ubuntu.MARKET.values()
        )

    def test_parallel_checks_require_the_exact_jobs_and_the_original_run(self):
        self.parallel_fixture()
        self.assertEqual(self.check(), (self.asset, None))
        for job in self.jobs:
            self.jobs.append(job)
            with self.assertRaises(ValueError):
                self.check()
            self.jobs.pop()
            with patch.dict(job, name="unknown"), self.assertRaises(ValueError):
                self.check()
            if job["conclusion"] == "skipped":
                continue
            for change in (
                {"run_id": 124},
                {"head_sha": "e" * 40},
                {"labels": ["ubuntu-latest"]},
                {"conclusion": "failure"},
                {"conclusion": "skipped"},
            ):
                with patch.dict(job, change), self.assertRaises(ValueError):
                    self.check()
            for step in job["steps"]:
                with patch.dict(step, conclusion="skipped"), self.assertRaises(ValueError):
                    self.check()
        self.jobs.pop()
        with self.assertRaises(ValueError):
            self.check()

    def test_parallel_market_checks_need_both_systems_and_explicit_dispatch(self):
        self.parallel_fixture()
        with self.assertRaises(ValueError):
            self.check("v1.0.0-alpha.1.p1.9.10")
        for job, live in zip(self.jobs[:2], self.jobs[-2:], strict=True):
            live.update(job | {"name": live["name"]})
            with self.assertRaises(ValueError):
                self.check()
        self.run["event"] = "workflow_dispatch"
        self.assertEqual(self.check(), (self.asset, None))
        for job in self.jobs[-2:]:
            for change in (
                {"run_id": 125},
                {"head_sha": "e" * 40},
                {"conclusion": "cancelled"},
                {"conclusion": "skipped"},
                {"steps": []},
            ):
                with patch.dict(job, change), self.assertRaises(ValueError):
                    self.check()

    def test_eleventh_patch_checks_both_query_modes_and_every_independent_market_job(self):
        tag = "v1.0.0-alpha.1.p1.9.11"
        self.run["event"] = "workflow_dispatch"
        with self.assertRaisesRegex(ValueError, "separate build"):
            self.check(tag)
        self.parallel_fixture()
        for system, install, live in zip(
            ubuntu.INSTALL, self.jobs[:2], self.jobs[-2:], strict=True
        ):
            version = system.removeprefix("ubuntu-")
            install["steps"].append(
                {"name": f"{version} 从 P1.9.10 升级并用原备份回退", "conclusion": "success"}
            )
            names = ubuntu.INSTALL_STEPS[system] | ubuntu.market_checks(system, 11)
            live.update(install | {"name": live["name"]})
            live["steps"] = [{"name": n, "conclusion": "success"} for n in names]
        self.assertEqual(self.check(tag), (self.asset, None))
        for install, live in zip(self.jobs[:2], self.jobs[-2:], strict=True):
            with (
                patch.dict(install["steps"][-1], conclusion="skipped"),
                self.assertRaises(ValueError),
            ):
                self.check(tag)
            for step in live["steps"]:
                with patch.dict(step, conclusion="skipped"), self.assertRaises(ValueError):
                    self.check(tag)
            pair = next(s for s in live["steps"] if "示例、日线表与历史量额" in s["name"])
            history = pair["name"].replace("示例、日线表与", "")
            with patch.dict(pair, name=history), self.assertRaises(ValueError):
                self.check(tag)

    def test_unreviewed_p19_patches_cannot_skip_the_installed_gates(self):
        for suffix in ("0", "011", "future", "11.extra"):
            with self.assertRaisesRegex(ValueError, "Unreviewed P1.9 patch"):
                self.check("v1.0.0-alpha.1.p1.9." + suffix)

    def test_patch_needs_upgrade_and_restore_on_both_desktops(self):
        version = "v1.0.0-alpha.1.p1.9.1"
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            with self.assertRaises(ValueError):
                self.check(version)
            job["steps"].append(
                {"name": f"{release} 从 P1.9 升级并用原备份回退", "conclusion": "success"}
            )
        self.assertEqual(self.check(version), (self.asset, None))
        for job in self.jobs:
            for state in ("skipped", "cancelled", "failure"):
                with patch.dict(job["steps"][-1], conclusion=state), self.assertRaises(ValueError):
                    self.check(version)
        # A prior run without these steps remains valid for historical checks.
        for job in self.jobs:
            job["steps"].pop()
        self.assertEqual(self.check("v1.0.0-alpha.1.p1.9"), (self.asset, None))

    def test_second_patch_checks_its_immediate_public_predecessor(self):
        version = "v1.0.0-alpha.1.p1.9.2"
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            job["steps"].append(
                {"name": f"{release} 从 P1.9 升级并用原备份回退", "conclusion": "success"}
            )
        self.assertEqual(self.check("v1.0.0-alpha.1.p1.9.1"), (self.asset, None))
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            with self.assertRaises(ValueError):
                self.check(version)
            job["steps"].append(
                {"name": f"{release} 从 P1.9.1 升级并用原备份回退", "conclusion": "success"}
            )
        self.assertEqual(self.check(version), (self.asset, None))
        for job in self.jobs:
            with patch.dict(job["steps"][-1], conclusion="skipped"), self.assertRaises(ValueError):
                self.check(version)

    def test_third_patch_needs_both_installed_history_and_previous_version(self):
        version = "v1.0.0-alpha.1.p1.9.3"
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            job["steps"].extend(
                [
                    {"name": f"{release} 从 P1.9.1 升级并用原备份回退", "conclusion": "success"},
                    {"name": f"{release} 已安装应用手动验证千日行情", "conclusion": "success"},
                ]
            )
        self.assertEqual(self.check("v1.0.0-alpha.1.p1.9.2"), (self.asset, None))
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            with self.assertRaises(ValueError):
                self.check(version)
            job["steps"].append(
                {"name": f"{release} 从 P1.9.2 升级并用原备份回退", "conclusion": "success"}
            )
        self.assertEqual(self.check(version), (self.asset, None))
        for job in self.jobs:
            for check in job["steps"][-2:]:
                for state in ("skipped", "failure", None):
                    with patch.dict(check, conclusion=state), self.assertRaises(ValueError):
                        self.check(version)

    def test_fourth_patch_needs_close_long_and_upgrade_on_each_installation(self):
        version = "v1.0.0-alpha.1.p1.9.4"
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            for step in (
                "从 P1.9.2 升级并用原备份回退",
                "已安装应用手动验证千日行情",
                "已安装应用手动核对收盘概览与已查指数",
            ):
                job["steps"].append({"name": f"{release} {step}", "conclusion": "success"})
        self.assertEqual(self.check("v1.0.0-alpha.1.p1.9.3"), (self.asset, None))
        for job, release in zip(self.jobs, ("24.04", "22.04"), strict=True):
            with self.assertRaises(ValueError):
                self.check(version)
            job["steps"].append(
                {"name": f"{release} 从 P1.9.3 升级并用原备份回退", "conclusion": "success"}
            )
        self.assertEqual(self.check(version), (self.asset, None))
        for job in self.jobs:
            for step in job["steps"][-3:]:
                for state in ("skipped", "failure", None):
                    with patch.dict(step, conclusion=state), self.assertRaises(ValueError):
                        self.check(version)

    def test_fifth_patch_needs_both_home_and_all_installed_market_checks(self):
        tag = "v1.0.0-alpha.1.p1.9.5"
        for job, release, market in zip(
            self.jobs, ("24.04", "22.04"), ("沪市", "深市"), strict=True
        ):
            for step in (
                "从 P1.9.4 升级并用原备份回退",
                "已安装应用手动验证千日行情",
                "已安装应用手动核对收盘概览与已查指数",
                "已安装应用手动核对首页行情",
                "已安装应用手动验证沪深合查",
                f"已安装应用手动核对{market}历史量额",
            ):
                with self.assertRaises(ValueError):
                    self.check(tag)
                job["steps"].append({"name": f"{release} {step}", "conclusion": "success"})
        self.assertEqual(self.check(tag), (self.asset, None))
        for job in self.jobs:
            for step in job["steps"][-6:]:
                for state in ("skipped", "failure", None):
                    with patch.dict(step, conclusion=state), self.assertRaises(ValueError):
                        self.check(tag)
            with (
                patch.dict(job["steps"][-1], name="仅验证示例与日线表"),
                self.assertRaises(ValueError),
            ):
                self.check(tag)

    def test_sixth_patch_needs_first_query_and_paired_basis_on_both_systems(self):
        tag = "v1.0.0-alpha.1.p1.9.6"
        for job, release, market in zip(
            self.jobs, ("24.04", "22.04"), ("沪市", "深市"), strict=True
        ):
            for step in (
                "从 P1.9.5 升级并用原备份回退",
                "安装版核对千日行情与三对相邻开市日",
                "已安装应用手动核对首页单查",
                "已安装应用手动核对收盘概览与已查指数",
                "已安装应用手动核对首页行情",
                "已安装应用手动验证沪深合查",
                f"已安装应用手动核对{market}历史量额",
            ):
                with self.assertRaises(ValueError):
                    self.check(tag)
                job["steps"].append({"name": f"{release} {step}", "conclusion": "success"})
        self.assertEqual(self.check(tag), (self.asset, None))
        for job in self.jobs:
            for step in job["steps"][-7:]:
                for state in ("skipped", "failure", None):
                    with patch.dict(step, conclusion=state), self.assertRaises(ValueError):
                        self.check(tag)
            with (
                patch.dict(job["steps"][-1], name="仅验证示例与日线表"),
                self.assertRaises(ValueError),
            ):
                self.check(tag)

    def test_seventh_patch_needs_references_minutes_and_snapshot_on_both_systems(self):
        self.check_quote_patch("v1.0.0-alpha.1.p1.9.7", "P1.9.6")

    def test_eighth_patch_requires_installed_table_on_each_system(self):
        self.check_quote_patch(
            "v1.0.0-alpha.1.p1.9.8", "P1.9.7", "已安装应用手动核对沪深收盘表、筛选与原价"
        )

    def test_ninth_patch_requires_pair_and_factors_on_both_systems(self):
        self.check_quote_patch(
            "v1.0.0-alpha.1.p1.9.9",
            "P1.9.8",
            "已安装应用手动核对沪深收盘表、筛选与原价",
            "已安装应用手动核对相邻两日收盘表与涨跌方向",
            "安装版逐日查两份沪深原价与两份累计因子",
        )

    def test_tenth_patch_also_requires_the_installed_archive_comparison(self):
        tag = "v1.0.0-alpha.1.p1.9.10"
        archive = {"name": "逐文件核对桌面包与刚构建的资源", "conclusion": "success"}
        self.jobs[0]["steps"].append(archive)
        self.check_quote_patch(
            tag,
            "P1.9.9",
            "已安装应用手动核对沪深收盘表、筛选与原价",
            "已安装应用手动核对相邻两日收盘表与涨跌方向",
            "安装版逐日查两份沪深原价与两份累计因子",
        )
        for state in ("skipped", "failure", None):
            with patch.dict(archive, conclusion=state), self.assertRaises(ValueError):
                self.check(tag)
        self.jobs[0]["steps"].remove(archive)
        with self.assertRaises(ValueError):
            self.check(tag)

    def check_quote_patch(self, tag, upgrade, *additional):
        for job, release, market in zip(
            self.jobs, ("24.04", "22.04"), ("沪市", "深市"), strict=True
        ):
            for step in (
                f"从 {upgrade} 升级并用原备份回退",
                "安装版核对千日行情与三对相邻开市日",
                "已安装应用手动核对首页单查",
                "已安装应用手动核对昨收与因子",
                "已安装应用手动核对盘后分时与原价",
                "已安装应用手动核对个股快照与同日原价",
                "已安装应用手动核对收盘概览与已查指数",
                "已安装应用手动核对首页行情",
                "已安装应用手动验证沪深合查",
                f"已安装应用手动核对{market}历史量额",
                *additional,
            ):
                with self.assertRaises(ValueError):
                    self.check(tag)
                job["steps"].append({"name": f"{release} {step}", "conclusion": "success"})
        self.assertEqual(self.check(tag), (self.asset, None))
        for job in self.jobs:
            for step in job["steps"][-(10 + len(additional)) :]:
                for state in ("skipped", "failure", None):
                    with patch.dict(step, conclusion=state), self.assertRaises(ValueError):
                        self.check(tag)
            with (
                patch.dict(
                    job["steps"][-9 - len(additional)],
                    name=job["steps"][-9 - len(additional)]["name"][:6]
                    + "已安装应用手动验证千日行情",
                ),
                self.assertRaises(ValueError),
            ):
                self.check(tag)
            with (
                patch.dict(job["steps"][-1], name="仅验证示例与日线表"),
                self.assertRaises(ValueError),
            ):
                self.check(tag)

    def test_vm_host_upgrade_cannot_replace_a_guest_upgrade(self):
        report = self.asset | {"name": "guanchao-jammy-" + COMMIT}
        host, guest = self.jobs
        guest.update(name=ubuntu.VM_JOB, labels=["ubuntu-24.04"])
        guest["steps"].extend({"name": s, "conclusion": "success"} for s in ubuntu.VM_STEPS)
        host["steps"].append({"name": "24.04 从 P1.9 升级并用原备份回退", "conclusion": "success"})
        upgrade = {"name": "22.04 从 P1.9 升级并用原备份回退", "conclusion": "success"}
        host["steps"].append(upgrade)

        def check():
            return ubuntu.validate_run(
                123, COMMIT, self.run, self.jobs, [self.asset, report], tag="v1.0.0-alpha.1.p1.9.1"
            )

        with self.assertRaises(ValueError):
            check()
        guest["steps"].append(host["steps"].pop())
        self.assertEqual(check(), (self.asset, report))

    def test_names(self):
        self.assertEqual(ubuntu.inputs(TAG, "123"), (TAG, 123))
        self.assertEqual(ubuntu.inputs("v1.0.0", "1"), ("v1.0.0", 1))
        for invalid in ["../../main", "v1.2", "v1.2.3\n", "v1.2.3~test"]:
            with self.assertRaises(ValueError):
                ubuntu.inputs(invalid, "123")
        with self.assertRaises(ValueError):
            ubuntu.inputs(TAG, "123/../456")

    def test_read_only_candidate_rejects_non_commit_refs_before_download(self):
        with patch.object(ubuntu, "api") as api:
            for invalid in ["main", TAG, "a" * 7, "b" * 41, COMMIT + "\n"]:
                with self.assertRaises(ValueError):
                    ubuntu.fetch_build(invalid, 123, self.work, tag=TAG)
            api.assert_not_called()

    def test_two_distinct_systems_required(self):
        self.assertEqual(set(ubuntu.REQUIRED), {"ubuntu-22.04", "ubuntu-24.04"})
        self.assertEqual(self.check(), (self.asset, None))
        for job in self.jobs:
            with patch.dict(job, labels=["ubuntu-latest"]), self.assertRaises(ValueError):
                self.check()
            with patch.dict(job, head_sha="d" * 40), self.assertRaises(ValueError):
                self.check()
            with patch.dict(job, conclusion="skipped"), self.assertRaises(ValueError):
                self.check()
            for step in job["steps"]:
                with patch.dict(step, conclusion="skipped"), self.assertRaises(ValueError):
                    self.check()

    def test_vm_needs_distinct_guest_evidence(self):
        jammy = self.jobs[1]
        jammy.update(name=ubuntu.VM_JOB, labels=["ubuntu-24.04"])
        report = self.asset | {"name": "guanchao-jammy-" + COMMIT}
        artifacts = [self.asset, report]

        def check():
            return ubuntu.validate_run(123, COMMIT, self.run, self.jobs, artifacts, tag=TAG)

        with self.assertRaises(ValueError):
            check()
        jammy["steps"].extend({"name": s, "conclusion": "success"} for s in ubuntu.VM_STEPS)
        self.assertEqual(check(), (self.asset, report))
        with self.assertRaises(ValueError):
            self.check()  # No guest record
        for step in jammy["steps"]:
            with patch.dict(step, conclusion="skipped"), self.assertRaises(ValueError):
                check()
        with patch.dict(jammy, name="offline"), self.assertRaises(ValueError):
            check()
        with patch.dict(report, expired=True), self.assertRaises(ValueError):
            check()
        with patch.dict(jammy, labels=["ubuntu-22.04"]), self.assertRaises(ValueError):
            check()
        with patch.dict(self.jobs[0], labels=["ubuntu-22.04"]), self.assertRaises(ValueError):
            check()

    def test_guest_report_binds_system_and_two_tested_files(self):
        record = self.work / "jammy.zip"
        deb, server, _ = ubuntu.filenames(TAG)
        packages = {deb: "1" * 64, server: "2" * 64}
        header = "ubuntu 22.04 amd64 glibc 2.35"
        lines = [header, COMMIT, *(f"{value}  {name}" for name, value in packages.items())]
        contents = "\n".join(lines) + "\n"
        for change in [
            contents.replace("22.04", "24.04"),
            contents.replace("amd64", "arm64"),
            contents.replace("2.35", "2.39"),
            contents.replace(COMMIT, "b" * 40),
            contents.replace("1" * 64, "4" * 64),
            contents.replace("2" * 64, "5" * 64),
            contents + "extra",
        ]:
            with ZipFile(record, "w") as z:
                z.writestr("jammy.txt", change)
            with self.assertRaises(ValueError):
                ubuntu.verify_guest(record, COMMIT, packages)
        with ZipFile(record, "w") as z:
            z.writestr("jammy.txt", contents)
        ubuntu.verify_guest(record, COMMIT, packages)

    def test_wrong_source_or_expired_file(self):
        for key, value in [
            ("head_sha", "d" * 40),
            ("path", "wrong.yml"),
            ("event", "pull_request"),
            ("conclusion", "failure"),
            ("head_repository", {"full_name": "other/Stock"}),
        ]:
            with patch.dict(self.run, {key: value}), self.assertRaises(ValueError):
                self.check()
        for key, value in [("expired", True), ("digest", ""), ("name", "different")]:
            with patch.dict(self.asset, {key: value}), self.assertRaises(ValueError):
                self.check()
        with patch.dict(self.asset["workflow_run"], id=456), self.assertRaises(ValueError):
            self.check()

    def test_zip_and_manifest_are_checked_before_extraction(self):
        files = {"README.txt": COMMIT.encode(), "desktop.deb": b"test", "examples/1.csv": b"csv"}
        manifest = "".join(f"{hashlib.sha256(b).hexdigest()}  {n}\n" for n, b in files.items())
        archive = self.work / "build.zip"
        for overrides, extra in [
            ({"desktop.deb": b"changed"}, ""),
            ({"extra.csv": b"unexpected"}, ""),
            ({"../other": b"unsafe"}, ""),
            ({}, manifest),
        ]:
            with ZipFile(archive, "w") as z:
                for name, data in (files | overrides).items():
                    z.writestr(name, data)
                z.writestr("SHA256SUMS", manifest + extra)
            with self.assertRaises(ValueError):
                ubuntu.check_zip(archive, self.work, ["desktop.deb"], COMMIT)
            self.assertFalse((self.work / "desktop.deb").exists())
        with ZipFile(archive, "w") as z:
            for name, data in files.items():
                z.writestr(name, data)
            z.writestr("SHA256SUMS", manifest)
        ubuntu.check_zip(archive, self.work, ["desktop.deb"], COMMIT)
        self.assertEqual((self.work / "desktop.deb").read_bytes(), b"test")
        self.assertFalse((self.work / "examples").exists())

    def test_remote_digest_must_match_before_publishing(self):
        path = self.work / "deb"
        path.write_bytes(b"test")
        item = {
            "name": "deb",
            "size": 4,
            "state": "uploaded",
            "digest": "sha256:" + ubuntu.digest(path),
        }
        ubuntu.verify_assets({"assets": [item]}, {"deb": path})
        for invalid in [
            [],
            [item, item],
            [item | {"digest": "wrong"}],
            [item | {"state": "starter"}],
        ]:
            with self.assertRaises(ValueError):
                ubuntu.verify_assets({"assets": invalid}, {"deb": path})

    def test_upgrade_notice_precedes_the_install_and_first_launch(self):
        folder = self.work / "docs/releases"
        folder.mkdir(parents=True)
        (self.work / "source").write_text(COMMIT)
        deb, _, _ = ubuntu.filenames(TAG)
        for lead in ("**升级须知**　请先备份。", ""):
            with (
                self.subTest(lead=lead),
                patch.object(ubuntu, "ROOT", self.work),
                patch.object(ubuntu, "check_build", return_value={deb: "b" * 64}),
            ):
                (folder / f"{TAG}.md").write_text(f"# 标题\n\n{lead}\n\n版本正文。")
                ubuntu.prepare(TAG, 123, self.work)
                notes = (self.work / "notes.md").read_text()
                self.assertEqual(notes.count("升级须知"), int(bool(lead)))
                if lead:
                    self.assertLess(notes.index(lead), notes.index("sudo apt install"))
                self.assertLess(notes.index("sudo apt install"), notes.index("版本正文。"))
                self.assertNotIn("{notice}", notes)

    def test_latest_preview_has_a_backup_notice_before_the_actual_commands(self):
        # Exercise the notes shipped with this checkout, including their exact heading.
        tag = next(reversed(ubuntu.UPGRADES))
        (self.work / "source").write_text(COMMIT)
        deb, _, _ = ubuntu.filenames(tag)
        with patch.object(ubuntu, "check_build", return_value={deb: "a" * 64}):
            ubuntu.prepare(tag, 123, self.work)
        notes = (self.work / "notes.md").read_text()
        intro, commands = notes.split("```bash", 1)
        self.assertIn("**升级须知**", intro)
        self.assertIn("备份", intro)
        self.assertIn(ubuntu.UPGRADES[tag], intro)
        self.assertIn(f"pkg='{deb}'", commands)
        self.assertLess(commands.index("sha256sum --check"), commands.index("sudo apt install"))
        self.assertLess(commands.index("sudo apt install"), commands.index("guanchao-stock-p1\n"))

    def test_existing_release_not_overwritten(self):
        for name, data in [("source", COMMIT), ("notes.md", "notes"), ("title", "title")]:
            (self.work / name).write_text(data)
        with (
            patch.object(ubuntu, "resolve_tag", return_value=COMMIT),
            patch.object(ubuntu, "api", return_value=[{"tag_name": TAG}]) as api,
        ):
            with self.assertRaisesRegex(ValueError, "exists"):
                ubuntu.publish(TAG, self.work)
            api.assert_called_once_with("releases?per_page=100")
