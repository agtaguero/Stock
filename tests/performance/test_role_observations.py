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
REVERSE = {
    "p19-native": "70aab2cd9a080a76ee1f024587772adb9760018cbb1e9665897303fea3560a30",
    "p19-inline": "9b0d47f881b2d1db1622cf5ea1dea6e33b1c896095519bed3eea41c9f2319085",
    "p198-native": "0726da057a1c9cff706944e752306e7aaae4bdd397b2fb1e1f9841944b8e27e7",
    "p198-inline": "e4915b3781bbe5a1979ef90027d4d4467e353e230b7ddb6c57d561b440a8c4b3",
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


def tables(folder="processes", pins=PINNED):
    data = report(FOLDER / folder)
    groups = data["groups"]
    assert {n: item["sha256_jsonl"] for n, item in groups.items()} == pins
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


def difference_tables(first, second):
    """Keep the per-method signs separate. Never compare pooled absolute medians."""

    def direction(v, w):
        return "均低" if v < 0 and w < 0 else "均高" if v > 0 and w > 0 else "未重复"

    for mode, title in (("native", "原生"), ("inline", "页内")):
        for field, unit in (("last_30", "尾段读数"), ("delta", "首尾增量")):
            alt = {"last_30": "earlier_30", "delta": "earlier_delta"}[field]
            rows = []
            for code, name in ROLE_LABELS.items():

                def diff(data, key, role=code, method=mode):
                    pss = data["groups"]["p19-" + method]["memory"][role]["pssKiB"]
                    later = data["groups"]["p198-" + method]["memory"][role]["pssKiB"]
                    return later[key] - pss[key]

                values = [diff(v, k) for k in (field, alt) for v in (first, second)]
                rows.append(
                    (
                        name,
                        [
                            f"{values[0] / 1024:+.2f}",
                            f"{values[1] / 1024:+.2f}",
                            direction(*values[:2]),
                            f"{values[2] / 1024:+.2f}",
                            f"{values[3] / 1024:+.2f}",
                            direction(*values[2:]),
                        ],
                    )
                )
            yield table(
                title + " · " + unit,
                ["首次", "复验", "同向", "前移首次", "前移复验", "前移同向"],
                rows,
            )
    pairs = []
    for mode, title in (("native", "原生"), ("inline", "页内")):
        for key in ("first_us", "last_us"):
            a, b = (r["paired"][mode][key] for r in (first, second))
            pairs.append(
                (
                    title + " · " + TIMINGS[key],
                    [
                        f"{a['median'] / 1000:+.2f}",
                        a["faster"],
                        f"{b['median'] / 1000:+.2f}",
                        b["faster"],
                        direction(a["median"], b["median"]),
                    ],
                )
            )
    yield table("同轮用时差", ["首次中位数", "更快次数", "复验中位数", "更快次数", "同向"], pairs)


def combined():
    reports = []
    for folder, pins in (("processes", PINNED), ("processes-reverse", REVERSE)):
        data = report(FOLDER / folder)
        assert {n: item["sha256_jsonl"] for n, item in data["groups"].items()} == pins
        reports.append(data)
    assert len(set(PINNED.values()) | set(REVERSE.values())) == 8
    yield from difference_tables(*reports)


def test_reverse_report_matches_observations():
    doc = (FOLDER / "process-reverse.md").read_text(encoding="utf-8")
    for part in (*tables("processes-reverse", REVERSE), *combined()):
        assert doc.count(part) == 1
