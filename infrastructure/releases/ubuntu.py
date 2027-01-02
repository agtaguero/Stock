"""Promote an existing tested Ubuntu artifact. Never execute code from the candidate."""

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

REPO = "agtaguero/Stock"
URL = f"https://github.com/{REPO}"
ROOT = Path(__file__).resolve().parents[2]
VM_JOB = "Ubuntu 22.04 独立虚拟机安装同一份桌面包并复测"
BUILD_JOB = "构建 Ubuntu 试用包"
INSTALL = {
    "ubuntu-24.04": "Ubuntu 24.04 安装同一份桌面包并复测",
    "ubuntu-22.04": "Ubuntu 22.04 安装同一份桌面包并复测",
}
MARKET = {"ubuntu-24.04": "Ubuntu 24.04 联网行情", "ubuntu-22.04": "Ubuntu 22.04 联网行情"}
CHECK_KIT = "核对本次构建的提交与清单"
UPLOAD = "保存未签名的测试包"
BUILD_STEPS = {
    "预检格式、类型、模块、协议与离线页",
    "后台、数据、研究与公共协议",
    "桌面单测与安装包",
    "核验试用包、二十六份虚构样例与离线手册",
    "记录试用包清单与桌面归档摘要",
    UPLOAD,
}
INSTALL_STEPS = {
    "ubuntu-24.04": {CHECK_KIT, "安装桌面应用并保留 Chromium 沙箱", "卸载测试应用"},
    "ubuntu-22.04": {
        CHECK_KIT,
        "核对构建提交和文件，准备 22.04 桌面测试环境",
        "安装同一份 deb，核验依赖、沙箱和独立后台",
        "卸载 22.04 测试应用",
    },
}
VM_STEPS = {
    "启动独立的 Ubuntu 22.04 虚拟机并核对系统版本",
    "在虚拟机内记录系统与两个安装文件的摘要",
    "保存 Ubuntu 22.04 实测记录",
    "清理测试虚拟机",
}
REQUIRED = {
    "ubuntu-24.04": {
        "安装桌面应用并保留 Chromium 沙箱",
        "验证桌面、回看、数据中心与独立服务",
        "无 X11 时验证 Wayland 主副窗、授权、窄窗与历史报告",
        UPLOAD,
    },
    "ubuntu-22.04": {
        "核对构建提交和文件，准备 22.04 桌面测试环境",
        "安装同一份 deb，核验依赖、沙箱和独立后台",
        "普通用户在 X11 和 Wayland 下运行安装版",
        "在 Mutter 42 无 X11 会话复验联动、资料库与五千条离线行情",
        "验证 IBus 拼音、快捷键和三种桌面会话中的辅助功能",
    },
}

# Preserve reproducibility for earlier releases. For this upgrade both systems
# must have installed the public predecessor, upgraded and restored a backup.
UPGRADES = {
    "v1.0.0-alpha.1.p1.9.1": "P1.9",
    "v1.0.0-alpha.1.p1.9.2": "P1.9.1",
    "v1.0.0-alpha.1.p1.9.3": "P1.9.2",
    "v1.0.0-alpha.1.p1.9.4": "P1.9.3",
    "v1.0.0-alpha.1.p1.9.5": "P1.9.4",
    "v1.0.0-alpha.1.p1.9.6": "P1.9.5",
    "v1.0.0-alpha.1.p1.9.7": "P1.9.6",
    "v1.0.0-alpha.1.p1.9.8": "P1.9.7",
    "v1.0.0-alpha.1.p1.9.9": "P1.9.8",
    "v1.0.0-alpha.1.p1.9.10": "P1.9.9",
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def inputs(tag, run):
    require(re.fullmatch(r"v\d+\.\d+\.\d+(?:-[a-z0-9]+(?:\.[a-z0-9]+)*)?", tag), "Bad tag")
    require(re.fullmatch(r"[1-9][0-9]{0,18}", run), "Bad Actions run ID")
    return tag, int(run)


def api(path, method="GET", data=None):
    cmd = ["gh", "api", "--method", method, f"repos/{REPO}/{path}"]
    if data is not None:
        cmd.extend(["--input", "-"])
    result = subprocess.run(
        cmd, check=True, capture_output=True, text=True, input=json.dumps(data) if data else None
    )
    return json.loads(result.stdout)


def resolve_tag(tag):
    ref = api(f"git/ref/tags/{tag}")
    require(ref["ref"] == f"refs/tags/{tag}", "Missing exact tag")
    obj = ref["object"]
    if obj["type"] == "tag":
        obj = api("git/tags/" + obj["sha"])["object"]
    require(obj["type"] == "commit" and re.fullmatch("[a-f0-9]{40}", obj["sha"]), "Bad tag target")
    return obj["sha"]


def check_job(run, job, runner, required):
    require(
        job["run_id"] == run["id"]
        and job["head_sha"] == run["head_sha"]
        and job["labels"] == [runner]
        and job["conclusion"] == "success",
        f"Wrong run, commit, runner or conclusion: {job.get('name', runner)}",
    )
    completed = {s["name"] for s in job["steps"] if s["conclusion"] == "success"}
    require(required <= completed, f"Missing checks: {sorted(required - completed)}")


def parallel_jobs(run, jobs, guest):
    # Names identify roles. A second 24.04 runner alone proves nothing about its guest.
    by_name = {job.get("name"): job for job in jobs}
    names = {BUILD_JOB, INSTALL["ubuntu-24.04"], *MARKET.values()}
    names.add(VM_JOB if guest else INSTALL["ubuntu-22.04"])
    require(len(jobs) == len(names) and set(by_name) == names, "Missing or ambiguous build jobs")
    check_job(run, by_name[BUILD_JOB], "ubuntu-24.04", BUILD_STEPS)
    states = {by_name[name]["conclusion"] for name in MARKET.values()}
    require(
        states == {"skipped"} or (states == {"success"} and run["event"] == "workflow_dispatch"),
        "Expected both manual market jobs or neither",
    )
    return by_name


def validate_run(number, sha, run, jobs, artifacts, *, tag):
    require(
        run["id"] == number
        and run["head_sha"] == sha
        and run["head_repository"]["full_name"] == REPO
        and run["path"] == ".github/workflows/application.yml"
        and run["event"] in {"push", "workflow_dispatch"}
        and run["status"] == "completed"
        and run["conclusion"] == "success",
        "Expected a successful application build of this exact commit in the same repository",
    )
    # Keep the original hosted Jammy path. A second ordinary 24.04 job never qualifies.
    guests = [j for j in jobs if j.get("name") == VM_JOB]
    # Earlier releases have two jobs and no separate build. Reject partial new layouts.
    split = len(jobs) != 2 or any(
        j.get("name") in {BUILD_JOB, INSTALL["ubuntu-24.04"], *MARKET.values()} for j in jobs
    )
    parallel = parallel_jobs(run, jobs, bool(guests)) if split else None
    for system, required in REQUIRED.items():
        quotes = set()
        if predecessor := UPGRADES.get(tag):
            version = system.removeprefix("ubuntu-")
            required = required | {f"{version} 从 {predecessor} 升级并用原备份回退"}
        if tag in {"v1.0.0-alpha.1.p1.9.3", "v1.0.0-alpha.1.p1.9.4", "v1.0.0-alpha.1.p1.9.5"}:
            # These previews advertise an installed, opt-in check on both systems.
            version = system.removeprefix("ubuntu-")
            quotes.add(f"{version} 已安装应用手动验证千日行情")
        if tag in {
            "v1.0.0-alpha.1.p1.9.4",
            "v1.0.0-alpha.1.p1.9.5",
            "v1.0.0-alpha.1.p1.9.6",
            "v1.0.0-alpha.1.p1.9.7",
            "v1.0.0-alpha.1.p1.9.8",
            "v1.0.0-alpha.1.p1.9.9",
            "v1.0.0-alpha.1.p1.9.10",
        }:
            version = system.removeprefix("ubuntu-")
            quotes.add(f"{version} 已安装应用手动核对收盘概览与已查指数")
        if tag == "v1.0.0-alpha.1.p1.9.10" and system == "ubuntu-24.04":
            required = required | {"逐文件核对桌面包与刚构建的资源"}
        if tag in {"v1.0.0-alpha.1.p1.9.9", "v1.0.0-alpha.1.p1.9.10"}:
            version = system.removeprefix("ubuntu-")
            quotes |= {
                f"{version} 已安装应用手动核对相邻两日收盘表与涨跌方向",
                f"{version} 安装版逐日查两份沪深原价与两份累计因子",
            }
        if tag in {"v1.0.0-alpha.1.p1.9.8", "v1.0.0-alpha.1.p1.9.9", "v1.0.0-alpha.1.p1.9.10"}:
            version = system.removeprefix("ubuntu-")
            quotes.add(f"{version} 已安装应用手动核对沪深收盘表、筛选与原价")
        if tag in {
            "v1.0.0-alpha.1.p1.9.7",
            "v1.0.0-alpha.1.p1.9.8",
            "v1.0.0-alpha.1.p1.9.9",
            "v1.0.0-alpha.1.p1.9.10",
        }:
            version = system.removeprefix("ubuntu-")
            quotes |= {
                f"{version} 已安装应用手动核对昨收与因子",
                f"{version} 已安装应用手动核对盘后分时与原价",
                f"{version} 已安装应用手动核对个股快照与同日原价",
            }
        if tag in {
            "v1.0.0-alpha.1.p1.9.6",
            "v1.0.0-alpha.1.p1.9.7",
            "v1.0.0-alpha.1.p1.9.8",
            "v1.0.0-alpha.1.p1.9.9",
            "v1.0.0-alpha.1.p1.9.10",
        }:
            # This longer check includes the same two thousand-bar histories.
            version = system.removeprefix("ubuntu-")
            quotes |= {
                f"{version} 已安装应用手动核对首页单查",
                f"{version} 安装版核对千日行情与三对相邻开市日",
            }
        if tag in {
            "v1.0.0-alpha.1.p1.9.5",
            "v1.0.0-alpha.1.p1.9.6",
            "v1.0.0-alpha.1.p1.9.7",
            "v1.0.0-alpha.1.p1.9.8",
            "v1.0.0-alpha.1.p1.9.9",
            "v1.0.0-alpha.1.p1.9.10",
        }:
            version = system.removeprefix("ubuntu-")
            market = "沪市" if version == "24.04" else "深市"
            quotes |= {
                f"{version} 已安装应用手动核对首页行情",
                f"{version} 已安装应用手动验证沪深合查",
                f"{version} 已安装应用手动核对{market}历史量额",
            }
        is_vm = system == "ubuntu-22.04" and bool(guests)
        runner = "ubuntu-24.04" if is_vm else system
        if parallel:
            # Never pool the results of installation, market or build jobs. Each must
            # attest to its own system, source and checks, even after a partial rerun.
            install = parallel[VM_JOB if is_vm else INSTALL[system]]
            required = (required - {UPLOAD}) | INSTALL_STEPS[system]
            if is_vm:
                required |= VM_STEPS
            if system == "ubuntu-24.04":
                required |= {
                    "核对安装目录中的原始归档并从同一提交复算资源",
                    "逐文件核对桌面包与刚构建的资源",
                    "进程暂停后核验授权、恢复、过期和迟到回执",
                }
            check_job(run, install, runner, required)
            live = parallel[MARKET[system]]
            if quotes or live["conclusion"] != "skipped":
                if is_vm:
                    quotes |= VM_STEPS - {"保存 Ubuntu 22.04 实测记录"}
                check_job(run, live, runner, quotes | INSTALL_STEPS[system])
            continue
        matches = [j for j in jobs if j["labels"] == [system] and j.get("name") != VM_JOB]
        if system == "ubuntu-22.04" and guests:
            require(len(guests) == 1 and guests[0]["labels"] == ["ubuntu-24.04"], "Bad VM host")
            matches.extend(guests)
            required = required | VM_STEPS
        require(len(matches) == 1, f"Missing or ambiguous runner: {system}")
        check_job(run, matches[0], runner, required | quotes)
    kit = artifact(artifacts, f"guanchao-ubuntu-amd64-{sha}", number, sha)
    report = artifact(artifacts, f"guanchao-jammy-{sha}", number, sha) if guests else None
    return kit, report


def artifact(artifacts, name, number, sha):
    matches = [a for a in artifacts if a["name"] == name]
    require(len(matches) == 1, f"Expected one artifact: {name}")
    item = matches[0]
    require(
        not item["expired"]
        and re.fullmatch(r"sha256:[0-9a-f]{64}", item["digest"] or "")
        and item["workflow_run"]["id"] == number
        and item["workflow_run"]["head_sha"] == sha,
        "Missing or expired artifact, checksum or commit mismatch",
    )
    return item


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch_build(sha, number, work, *, tag):
    require(re.fullmatch(r"[0-9a-f]{40}", sha), "Expected the full build commit")
    path = f"actions/runs/{number}"
    kit, report = validate_run(
        number,
        sha,
        api(path),
        api(path + "/jobs?per_page=100")["jobs"],
        api(path + "/artifacts?per_page=100")["artifacts"],
        tag=tag,
    )
    work.mkdir()
    download(kit, work / "download.zip")
    if report:
        require(report["size_in_bytes"] < 65536, "Oversized VM report")
        download(report, work / "jammy.zip")
    (work / "source").write_text(sha)
    (work / "jammy-runner").write_text("vm" if report else "hosted")
    print(sha, kit["name"], kit["digest"])


def download(item, archive):
    with archive.open("xb") as stream:
        subprocess.run(
            ["gh", "api", f"repos/{REPO}/actions/artifacts/{item['id']}/zip"],
            stdout=stream,
            check=True,
        )
    require(archive.stat().st_size == item["size_in_bytes"], "Archive length mismatch")
    require("sha256:" + digest(archive) == item["digest"], "Actions archive checksum mismatch")


def verify_guest(archive, sha, packages):
    # Exact contents cover the same bytes the publisher will upload, not just a version string.
    expected = "ubuntu 22.04 amd64 glibc 2.35\n" + sha + "\n"
    expected += "".join(f"{checksum}  {name}\n" for name, checksum in packages.items())
    with ZipFile(archive) as z:
        require(z.namelist() == ["jammy.txt"], "Unexpected VM report contents")
        require(z.getinfo("jammy.txt").file_size < 4096, "Oversized guest record")
        require(z.read("jammy.txt") == expected.encode(), "Wrong Jammy system, commit or packages")
    print("Verified Ubuntu 22.04 VM, commit and both package checksums")


def check_zip(archive, target, wanted, sha):
    # Read by exact name. Never extract an archive tree or execute scripts in it.
    with ZipFile(archive) as z:
        names = set()
        total = 0
        for info in z.infolist():
            name = info.filename
            require(
                re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._/-]*", name)
                and ".." not in name
                and "//" not in name
                and not stat.S_ISLNK(info.external_attr >> 16)
                and name not in names,
                "Unsafe or duplicate ZIP entry",
            )
            names.add(name)
            total += info.file_size
        require(total < 2**31 and z.getinfo("SHA256SUMS").file_size < 1_000_000, "Oversized kit")
        require(z.getinfo("README.txt").file_size < 1_000_000, "Oversized README")
        require(sha in z.read("README.txt").decode(), "Kit belongs to another commit")
        files = {name for name in names if not name.endswith("/")} - {"SHA256SUMS"}
        seen = set()
        for line in z.read("SHA256SUMS").decode().splitlines():
            checksum, name = line.split("  ", 1)
            require(name in files and name not in seen, "Unlisted or duplicate file")
            seen.add(name)
            with z.open(name) as stream:
                require(
                    hashlib.file_digest(stream, "sha256").hexdigest() == checksum, "Bad checksum"
                )
        require(files == seen and set(wanted) <= seen, "Incomplete archive or manifest")
        for name in wanted:
            with z.open(name) as src, (target / name).open("xb") as dst:
                shutil.copyfileobj(src, dst)
        print(f"{len(seen)} checksums validated")


def filenames(tag):
    version = tag[1:]
    return (
        f"guanchao-stock-p1-{version}-linux-amd64.deb",
        f"stock-server-{version}-linux-amd64.tar.gz",
        f"Stock-{version}-ubuntu-amd64.zip",
    )


def check_build(tag, work):
    sha = (work / "source").read_text()
    deb, server, kit = filenames(tag)
    out = work / "assets"
    out.mkdir()
    check_zip(work / "download.zip", out, [deb, server], sha)
    (work / "download.zip").rename(out / kit)
    for field, expected in {
        "Package": "guanchao-stock-p1",
        "Architecture": "amd64",
        "Version": tag[1:].replace("-", "~", 1),
    }.items():
        actual = subprocess.check_output(["dpkg-deb", "-f", out / deb, field], text=True).strip()
        require(actual == expected, f"Wrong Debian {field}")
    checksums = {name: digest(out / name) for name in (deb, server, kit)}
    runner = (work / "jammy-runner").read_text()
    require(runner in {"vm", "hosted"}, "Missing or unknown Jammy environment")
    if runner == "vm":
        verify_guest(work / "jammy.zip", sha, {deb: checksums[deb], server: checksums[server]})
    (out / "SHA256SUMS").write_text("".join(f"{h}  {name}\n" for name, h in checksums.items()))
    print((out / "SHA256SUMS").read_text())
    return checksums


def prepare(tag, number, work):
    checksums = check_build(tag, work)
    sha = (work / "source").read_text()
    deb, server, kit = filenames(tag)
    title, details = (ROOT / "docs/releases" / f"{tag}.md").read_text().strip().split("\n", 1)
    require(title.startswith("# ") and details.strip(), "Missing release notes")
    # The command starts the app and can migrate an existing database.
    # Keep a version-specific upgrade notice ahead of the first command.
    details = details.strip()
    notice = ""
    if details.startswith("**升级须知**"):
        first, _, details = details.partition("\n\n")
        notice = first + "\n\n"
    base = f"{URL}/releases/download/{tag}"
    body = f"""**[下载 Ubuntu 桌面安装包（.deb）]({base}/{deb})** · [校验值]({base}/SHA256SUMS) · [完整试用包]({base}/{kit})

{notice}在下载目录打开终端。校验通过后会安装并用普通账号启动。以后可在应用菜单搜索「观潮研究演练 P1」或「Guanchao Stock P1」。

```bash
pkg='{deb}'
echo "{checksums[deb]}  $pkg" | sha256sum --check --strict &&
  sudo apt install "./$pkg" &&
  guanchao-stock-p1
```

{details.strip()}

桌面已含后台。[独立后台]({base}/{server})供单独部署。完整试用包内含同一份桌面包、后台、离线手册、视频及样例。解压后用包内清单核对，单独下载使用本页的校验值。

[安装、备份与回退]({URL}/blob/{sha}/docs/running.md) · [构建与两版 Ubuntu 实测]({URL}/actions/runs/{number}) · [源码]({URL}/commit/{sha})
"""
    (work / "title").write_text(title[2:])
    (work / "notes.md").write_text(body)


def verify_assets(release, expected):
    assets = release["assets"]
    require(
        len(assets) == len(expected)
        and {a["name"] for a in assets} == set(expected)
        and all(
            a["state"] == "uploaded"
            and a["size"] == expected[a["name"]].stat().st_size
            and a["digest"] == "sha256:" + digest(expected[a["name"]])
            for a in assets
        ),
        "Remote asset mismatch",
    )


def publish(tag, work):
    sha = (work / "source").read_text()
    require(resolve_tag(tag) == sha, "Tag moved")
    out = work / "assets"
    expected = {name: out / name for name in (*filenames(tag), "SHA256SUMS")}
    data = {
        "tag_name": tag,
        "target_commitish": sha,
        "draft": True,
        "prerelease": "-" in tag,
        "name": (work / "title").read_text(),
        "body": (work / "notes.md").read_text(),
    }
    releases = api("releases?per_page=100")
    require(not any(r["tag_name"] == tag for r in releases), "Release exists. Nothing overwritten.")
    draft = api("releases", "POST", data)
    require(draft["draft"] and draft["tag_name"] == tag, "Expected a new draft")
    release_path = f"releases/{draft['id']}"
    print("Created draft", draft["id"], flush=True)
    subprocess.run(["gh", "release", "upload", tag, "--repo", REPO, *expected.values()], check=True)
    remote = api(release_path)
    require(remote["draft"] and remote["tag_name"] == tag, "Draft changed")
    verify_assets(remote, expected)
    require(resolve_tag(tag) == sha, "Tag moved before publication")
    released = api(release_path, "PATCH", {"draft": False})
    require(
        not released["draft"] and released["prerelease"] == data["prerelease"],
        "Wrong release state",
    )
    print(released["html_url"])


def verify_public(tag, work):
    for name in (*filenames(tag), "SHA256SUMS"):
        url = f"{URL}/releases/download/{tag}/{name}"
        downloaded = work / "public-download"
        subprocess.run(
            [
                "curl",
                "--disable",
                "-fsSL",
                "--proto",
                "=https",
                "--retry",
                "4",
                "--retry-all-errors",
                "--retry-delay",
                "3",
                "--max-time",
                "180",
                "--output",
                downloaded,
                url,
            ],
            check=True,
        )
        require(digest(downloaded) == digest(work / "assets" / name), "Public checksum mismatch")
        print("Anonymous download OK", name, digest(downloaded))


if __name__ == "__main__":
    tag, number = inputs(os.environ["STOCK_TAG"], os.environ["STOCK_RUN"])
    work = Path(os.environ["RUNNER_TEMP"]) / "ubuntu-release"
    if sys.argv[1] == "fetch":
        fetch_build(resolve_tag(tag), number, work, tag=tag)
    elif sys.argv[1] == "fetch-candidate":
        fetch_build(os.environ["STOCK_COMMIT"], number, work, tag=tag)
    elif sys.argv[1] == "check-candidate":
        check_build(tag, work)
    elif sys.argv[1] == "prepare":
        prepare(tag, number, work)
    elif sys.argv[1] == "publish":
        publish(tag, work)
    elif sys.argv[1] == "verify-public":
        verify_public(tag, work)
    else:
        raise SystemExit("unknown release command")
