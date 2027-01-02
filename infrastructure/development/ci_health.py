"""Read-only health of Stock's application workflow. Never fetch logs or artifacts."""

import argparse
import json
import math
import statistics
import subprocess
import sys
from collections import Counter
from datetime import datetime

REPO = "agtaguero/Stock"
WORKFLOW = ".github/workflows/application.yml"
BASELINE = "只读查询集成分支上次成功推送的静态检查"
PREFLIGHT = "预检格式、类型、模块、协议与离线页"
MARKERS = ("复用 Python 静态检查", "复用桌面静态检查")
BUILD = "构建 Ubuntu 试用包"
NOBLE = "Ubuntu 24.04 安装同一份桌面包并复测"
X11 = {"full": "验证桌面、回看、数据中心与独立服务", "scoped": "验证桌面、按改动范围运行 X11 回归"}
JAMMY = {"Ubuntu 22.04 安装同一份桌面包并复测", "Ubuntu 22.04 独立虚拟机安装同一份桌面包并复测"}
MARKETS = {"Ubuntu 24.04 联网行情", "Ubuntu 22.04 联网行情"}
FAILURES = {"failure", "timed_out", "startup_failure", "action_required"}
EVENTS = {"push": "推送", "pull_request": "PR", "workflow_dispatch": "手动"}
ERRORS = (OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError, AttributeError)


def api(path):
    data = subprocess.check_output(
        ["gh", "api", f"repos/{REPO}/actions/{path}"],
        stderr=subprocess.DEVNULL,
        timeout=8,
    )
    return json.loads(data)


def stage(name):
    # Categorize the failing step. Its name is not evidence of the underlying cause.
    for group, patterns in (
        ("预检", ("预检", "复算")),
        ("行情验证", ("已安装应用手动", "安装版核对千日", "安装版逐日查")),
        ("桌面交互", ("验证桌面、", "X11", "Wayland", "Mutter", "IBus", "查看已安装应用")),
        ("后台与协议", ("后台、数据",)),
        ("桌面单测与打包", ("桌面单测", "试用包", "保存未签名", "逐文件核对")),
        ("升级回退", ("升级并用原备份",)),
        ("安装与环境", ("安装", "解包", "准备", "LXD", "虚拟机", "actions/", "setup-uv")),
    ):
        if any(text in name for text in patterns):
            return group
    return "其他"


def seconds(start, end):
    duration = (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds()
    if duration < 0:
        raise ValueError("invalid duration")
    return int(duration)


def phase(jobs, expected, *, start=None):
    """First attempt only. Do not turn an incomplete pair or an unrequested phase green."""
    if not jobs:
        return None
    states = {j["conclusion"] for j in jobs}
    if states & FAILURES:
        result = "failure"
    elif "cancelled" in states:
        result = "cancelled"
    elif len(jobs) == expected and states == {"success"}:
        start = start or min(j["started_at"] for j in jobs)
        return {"first": "success", "seconds": seconds(start, max(j["completed_at"] for j in jobs))}
    else:
        result = "unknown"
    return {"first": result, "seconds": None}


def split_checks(run, first):
    jobs = {j["name"]: j for j in first}
    if run["event"] == "pull_request" or BUILD not in jobs:
        return None
    offline = [j for name, j in jobs.items() if name in {BUILD, NOBLE, *JAMMY}]
    market = [j for name, j in jobs.items() if name in MARKETS]
    if len(jobs) != len(first) or len(JAMMY.intersection(jobs)) > 1:
        raise ValueError("duplicate application jobs")
    paired = phase(offline, 3, start=run["created_at"])
    overlap = None
    if paired and paired["first"] == "success":
        installs = [j for j in offline if j["name"] != BUILD]
        start = max(j["started_at"] for j in installs)
        end = min(j["completed_at"] for j in installs)
        overlap = seconds(start, end) if start < end else 0
    return {"offline": paired, "market": phase(market, 2), "overlap_s": overlap}


def x11_check(run, jobs):
    # The build job on a push has two skipped PR steps with the same names.
    target = "offline" if run["event"] == "pull_request" else NOBLE
    steps = {s["name"]: s for j in jobs if j["name"] == target for s in (j["steps"] or [])}
    if not all(name in steps for name in X11.values()):
        return None
    active = [key for key, name in X11.items() if steps[name]["conclusion"] != "skipped"]
    if len(active) != 1:
        return None
    item = steps[X11[active[0]]]
    elapsed = None
    if item["conclusion"] == "success" and item.get("started_at") and item.get("completed_at"):
        elapsed = seconds(item["started_at"], item["completed_at"])
    return {"scope": active[0], "first": item["conclusion"], "seconds": elapsed}


def inspect_run(run, page):
    jobs = page["jobs"]
    attempt = run["run_attempt"]
    if (
        not jobs
        or len(jobs) != page["total_count"]
        or {j["run_attempt"] for j in jobs} != set(range(1, attempt + 1))
        or any(j["run_id"] != run["id"] or j["head_sha"] != run["head_sha"] for j in jobs)
    ):
        raise ValueError("incomplete job history")
    # A partial rerun copies successful jobs under new IDs with their original times.
    unique = {}
    for job in jobs:
        # A cancelled, never-assigned dependent job can "end" one second before it
        # starts (53113162921). Count the run and the work already performed.
        if job["conclusion"] == "cancelled" and not job.get("runner_id") and not job["steps"]:
            continue
        if job["conclusion"] != "skipped" and job["started_at"] and job["completed_at"]:
            key = (job["name"], job["started_at"], job["completed_at"])
            unique[key] = seconds(job["started_at"], job["completed_at"])
    first = [j for j in jobs if j["run_attempt"] == 1 and j["conclusion"] != "skipped"]
    failed = [j for j in first if j["conclusion"] in FAILURES]
    if attempt == 1:
        result = run["conclusion"]
    elif failed:
        result = "failure"
    elif any(j["conclusion"] == "cancelled" for j in first):
        result = "cancelled"
    elif first and all(j["conclusion"] == "success" for j in first):
        result = "success"
    else:
        result = "unknown"
    elapsed = None
    if first and result == "success":
        elapsed = seconds(run["created_at"], max(j["completed_at"] for j in first))
    failing_steps = [
        step for j in failed for step in (j["steps"] or []) if step["conclusion"] in FAILURES
    ]
    cause = None
    if result in FAILURES:
        culprit = min(failing_steps, key=lambda s: s.get("started_at") or "", default=None)
        cause = stage(culprit["name"]) if culprit else "作业中断"
    steps = {s["name"]: s["conclusion"] for j in first for s in (j["steps"] or [])}
    reused = None
    if steps.get(BASELINE) == steps.get(PREFLIGHT) == "success" and all(
        steps.get(key) in ("success", "skipped") for key in MARKERS
    ):
        reused = [steps[key] == "success" for key in MARKERS]
    return {
        "run": run["id"],
        "event": EVENTS.get(run["event"], "其他"),
        "first": result,
        "stage": cause,
        "seconds": elapsed,
        "runner_seconds": sum(unique.values()),
        "reruns": attempt - 1,
        "recovered": result in FAILURES and run["conclusion"] == "success",
        "reused": reused,
        "split": split_checks(run, first),
        "x11": x11_check(run, first),
    }


def history(limit):
    path = f"workflows/application.yml/runs?status=completed&per_page={limit}"
    runs = api(path)["workflow_runs"]
    records, missing = [], 0
    for run in runs:
        try:
            key = run["id"]
            if (
                type(key) is not int
                or key <= 0
                or run["path"] != WORKFLOW
                or run["status"] != "completed"
                or run["repository"]["full_name"] != REPO
            ):
                raise ValueError("unexpected run")
            page = api(f"runs/{key}/jobs?filter=all&per_page=100")
            records.append(inspect_run(run, page))
        except ERRORS:
            missing += 1
    return records, missing


def first_metrics(records):
    times = sorted(r["seconds"] for r in records if r["seconds"] is not None)
    passed = sum(r["first"] == "success" for r in records)
    failed = sum(r["first"] in FAILURES for r in records)
    cancelled = sum(r["first"] == "cancelled" for r in records)
    return {
        "passed": passed,
        "failed": failed,
        "cancelled": cancelled,
        "other": len(records) - passed - failed - cancelled,
        "pass_rate": round(passed * 100 / (passed + failed), 1) if passed + failed else None,
        "median_s": statistics.median(times) if times else None,
        "p90_s": times[math.ceil(len(times) * 0.9) - 1] if times else None,
    }


def metrics(records):
    return {
        **first_metrics(records),
        "reruns": sum(r["reruns"] for r in records),
        "recovered": sum(r["recovered"] for r in records),
        "runner_s": sum(r["runner_seconds"] for r in records),
    }


def report(records, missing):
    events = sorted({r["event"] for r in records})
    x11 = {}
    for event in events:
        rows = [r["x11"] for r in records if r["event"] == event and r["x11"]]
        if rows:
            x11[event] = {key: first_metrics([r for r in rows if r["scope"] == key]) for key in X11}
    hits = [r["reused"] for r in records if r["reused"] is not None]
    failures = [r for r in records if r["stage"]]
    split = [r["split"] for r in records if r["split"]]
    overlaps = [s["overlap_s"] for s in split if s["overlap_s"] is not None]
    return {
        "runs": len(records),
        "missing": missing,
        "total": metrics(records),
        "events": {key: metrics([r for r in records if r["event"] == key]) for key in events},
        "x11": x11,
        "split": {
            "offline": first_metrics([s["offline"] for s in split]),
            "market": first_metrics([s["market"] for s in split if s["market"]]),
            "overlap_median_s": statistics.median(overlaps) if overlaps else None,
        },
        "eligible": len(hits),
        "python_hits": sum(h[0] for h in hits),
        "desktop_hits": sum(h[1] for h in hits),
        "failures": [
            {
                "stage": key,
                "count": count,
                "latest": next(r["run"] for r in failures if r["stage"] == key),
            }
            for key, count in Counter(r["stage"] for r in failures).most_common()
        ],
    }


def minutes(value):
    return "—" if value is None else f"{value / 60:.1f}"


def markdown(data):
    yield f"## 观潮应用 CI · 最近 {data['runs'] + data['missing']} 次已结束运行"
    yield ""
    yield "|触发|首过|首败|取消|其他|首过率|中位分钟|P90 分钟|重跑次数|重跑恢复|"
    yield "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"
    for event, row in [("全部", data["total"]), *data["events"].items()]:
        rate = "—" if row["pass_rate"] is None else f"{row['pass_rate']:.1f}%"
        yield (
            f"|{event}|{row['passed']}|{row['failed']}|{row['cancelled']}|{row['other']}|{rate}|"
            f"{minutes(row['median_s'])}|{minutes(row['p90_s'])}|{row['reruns']}|{row['recovered']}|"
        )
    yield ""
    yield f"缺少完整记录的 {data['missing']} 次未纳入。首过率排除取消及其他结果，耗时只统计首跑通过的运行，含排队。"
    yield ""
    yield f"- 去重后各次作业累计约 {minutes(data['total']['runner_s'])} 分钟，仅反映运行时间。"
    n = data["eligible"]
    if n:
        for label, count in (("Python", data["python_hits"]), ("桌面", data["desktop_hits"])):
            yield f"- {label} 静态预检复用 {count}/{n}（{100 * count / n:.1f}%）。"
    else:
        yield "- 本窗口没有可统计复用的功能分支首跑。"
    if data["x11"]:
        yield ""
        yield "### Ubuntu 24.04 X11 首轮步骤"
        yield ""
        yield "|触发|范围|通过|失败|取消|其他|通过中位分钟|"
        yield "|---|---|---:|---:|---:|---:|---:|"
        for event, rows in data["x11"].items():
            for key, label in (("full", "全量"), ("scoped", "按改动")):
                row = rows[key]
                if any(row[k] for k in ("passed", "failed", "cancelled", "other")):
                    yield (
                        f"|{event}|{label}|{row['passed']}|{row['failed']}|{row['cancelled']}|"
                        f"{row['other']}|{minutes(row['median_s'])}|"
                    )
    split = data["split"]
    if any(split["offline"][key] for key in ("passed", "failed", "cancelled", "other")):
        yield ""
        yield "### 并行工作流首轮"
        yield ""
        for label, key in (("离线构建与双系统验收", "offline"), ("已启动的手动行情检查", "market")):
            row = split[key]
            yield (
                f"- {label}通过 {row['passed']} 次，失败 {row['failed']} 次，取消 {row['cancelled']} 次，"
                f"其他 {row['other']} 次。通过用时中位数 {minutes(row['median_s'])} 分钟。"
            )
        yield f"- 离线通过的两套系统作业重叠中位数 {minutes(split['overlap_median_s'])} 分钟。"
    if data["failures"]:
        yield ""
        yield "### 首次失败的环节"
        yield ""
        for group in data["failures"]:
            url = f"https://github.com/{REPO}/actions/runs/{group['latest']}/attempts/1"
            yield f"- {group['stage']} {group['count']} 次 · [最近一次]({url})"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.limit <= 100:
        parser.error("--limit must be between 1 and 100")
    try:
        data = report(*history(args.limit))
    except ERRORS:
        sys.exit("无法读取应用工作流。请检查 gh 的 Actions 只读访问和网络。")
    print(json.dumps(data, ensure_ascii=False) if args.json else "\n".join(markdown(data)))
    if data["missing"]:
        sys.exit("部分作业记录不全，统计已排除这些运行。")


if __name__ == "__main__":
    main()
