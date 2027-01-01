"""Publish comparable windows from four pinned traces, without summing medians."""

from pathlib import Path

from .role_memory import ROLES, report

FOLDER = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
PINNED = {
    "p19-native": "378d4fac590040086d6c41bbef61b215f34a56ca4674c50a99db640c5f53da9d",
    "p19-inline": "7c521ce3566450f5966f367611192510f703caa7fe727512da028a09b5225b2b",
    "p198-native": "97ee6e2f4a65b3f52e86b8731def094f1ffae29732d3f3be47d4cd83e09d7055",
    "p198-inline": "a837d7c194db485ba8870adbce0a2dbb3ed46ae2c00a7f26a1459ddef565427a",
}
LABELS = {
    "p19-native": "P1.9 原生",
    "p198-native": "P1.9.8 原生",
    "p19-inline": "P1.9 页内",
    "p198-inline": "P1.9.8 页内",
}
ROLE_LABELS = {
    "all": "全组",
    "main": "主进程",
    "renderer": "页面",
    "gpu": "绘图",
    "utility": "工具",
    "zygote": "派生",
    "server": "本机后台",
}
TIMINGS = {
    "switch_us": "切股",
    "first_us": "首次核对",
    "last_us": "末页",
    "normal_intervals_us": "连续播放",
    "restart_intervals_us": "重启轮",
}


def table(title, headings, rows):
    def line(items):
        return "| " + " | ".join(map(str, items)) + " |"

    lines = [line([title, *headings]), line(["---", *(["---:"] * len(headings))])]
    for name, values in rows:
        assert len(values) == len(headings)
        lines.append(line([name, *values]))
    return "\n".join(lines)


def tables():
    data = report(FOLDER / "processes")
    groups = data["groups"]
    assert {n: item["sha256_jsonl"] for n, item in groups.items()} == PINNED
    assert set(groups) == set(LABELS)
    assert set(ROLE_LABELS) == set(ROLES) | {"all"}
    paired = []
    for method, label in [("native", "原生"), ("inline", "页内")]:
        for key in ("first_us", "last_us"):
            pair = data["paired"][method][key]
            paired.append(
                (
                    label + " · " + TIMINGS[key],
                    [
                        f"{pair['median'] / 1000:+.2f}",
                        pair["faster"],
                        pair["slower"],
                        pair["same"],
                        f"{pair['max'] / 1000:+.2f}",
                        "、".join(map(str, pair["slowest_cycles"])),
                    ],
                )
            )
    yield table("同轮差值", ["中位差", "更快", "更慢", "相同", "最大差", "最大差轮次"], paired)
    latencies = []
    overview = []
    gaps = []
    for name, label in LABELS.items():
        row = groups[name]
        for key, timing in TIMINGS.items():
            item = row[key]
            latencies.append(
                (
                    label + " · " + timing,
                    [
                        item["count"],
                        *(f"{item[m] / 1000:.2f}" for m in ("median", "p95", "p99", "max")),
                    ],
                )
            )
        normal = row["normal_intervals_us"]
        restarts = row["restart_intervals_us"]
        gaps.append(
            (
                label,
                [
                    row["ticks"],
                    len(normal["missed"]) + len(restarts["missed"]),
                    *(x[k] for x in (normal, restarts) for k in ("over1250ms", "over1500ms")),
                    len(row["second_open"]),
                    row["post_gc"]["present"],
                ],
            )
        )
        pss = row["memory"]["all"]["pssKiB"]
        overview.append(
            (
                label,
                [
                    *(f"{pss[n] / 1024:.2f}" for n in ("after_warmup", "last_30", "earlier_30")),
                    f"{pss['delta'] / 1024:+.2f}",
                    f"{pss['earlier_delta'] / 1024:+.2f}",
                    f"{pss['peak_idle'] / 1024:.2f}",
                    f"{pss['peak_review'] / 1024:.2f}",
                ],
            )
        )
    yield table("项目", ["次数", "P50", "P95", "P99", "最大"], latencies)
    yield table(
        "版本与路径",
        [
            "更新",
            "漏记",
            "连续 >1.25 秒",
            "连续 >1.5 秒",
            "重启 >1.25 秒",
            "重启 >1.5 秒",
            "同窗重试",
            "回收后仍可读",
        ],
        gaps,
    )
    yield table(
        "空闲 PSS",
        ["6–35", "451–480", "445–474", "尾窗差", "前移差", "空闲峰值", "核对峰值"],
        overview,
    )
    for name, label in LABELS.items():
        memory = groups[name]["memory"]
        sums = []
        hours = []
        windows = []
        for key, role in ROLE_LABELS.items():
            measures = memory[key]
            pss = measures["pssKiB"]
            windows.append(
                (
                    role,
                    [
                        *(
                            f"{pss[k] / 1024:.2f}"
                            for k in ("after_warmup", "last_30", "earlier_30")
                        ),
                        f"{pss['delta'] / 1024:+.2f}",
                        f"{pss['earlier_delta'] / 1024:+.2f}",
                        f"{pss['idle_minus_review']['median'] / 1024:+.2f}",
                    ],
                )
            )
            hours.append(
                (
                    role,
                    [*(f"{n / 1024:.2f}" for n in pss["hourly"]), f"{pss['peak_idle'] / 1024:.2f}"],
                )
            )
            sums.append(
                (
                    role,
                    [
                        f"{measures[c]['sum_delta_30'] / (30 * 1024):+.2f}"
                        for c in ("pssKiB", "anonKiB", "fileKiB", "shmemKiB", "privateKiB")
                    ],
                )
            )
        yield table(
            label, ["6–35", "451–480", "445–474", "尾窗差", "前移差", "空闲减核对"], windows
        )
        yield table(label, ["PSS 均值差", "匿名", "文件", "共享内存", "独占常驻"], sums)
        yield table(label, [*range(1, 9), "峰值"], hours)


def test_process_report_matches_observations():
    doc = (FOLDER / "process-split.md").read_text(encoding="utf-8")
    for part in tables():
        assert doc.count(part) == 1
