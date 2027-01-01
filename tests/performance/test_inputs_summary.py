"""Show each completed version pair separately. Replay both days from the raw logs."""

from pathlib import Path

from .inputs_p19 import report

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"


def overview():
    rows = [
        "| 批次与路径 | 空闲 PSS 增量 A → B | 增量之差 | 前移窗口之差 | 首查 P95 | 末页 P95 | 切股 P95 | 切股超 150 毫秒 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    gaps = [
        "| 批次与路径 | 常规超 1.25 秒 | 常规超 1.5 秒 | 重启超 1.25 秒 | 重启超 1.5 秒 | 未观察到的更新 | 弱引用可读峰值 | 末次回收后仍可读 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for n in (1, 2):
        data = report(ROOT / f"batch{n}")
        for path, label in (("native", "原生"), ("inline", "页内")):
            pair = [data[f"p{v}-{path}"] for v in (18, 19)]
            label = f"{n} · {label}"
            pss = [v["resources"]["pssKiB"] for v in pair]
            entries = [label, " → ".join(f"{v['delta'] / 1024:+.2f}" for v in pss)]
            entries.extend(
                f"{(pss[1][key] - pss[0][key]) / 1024:+.2f}" for key in ("delta", "earlier_delta")
            )
            entries.extend(
                " → ".join(f"{v[key]['p95'] / 1000:.1f}" for v in pair)
                for key in ("first_us", "last_us", "switch_us")
            )
            entries.append(" → ".join(str(v["switch_us"]["over150ms"]) for v in pair))
            rows.append("| " + " | ".join(entries) + " |")
            clocks = ("normal_intervals_us", "restart_intervals_us")
            other = [label]
            for key in clocks:
                for count in ("over1250ms", "over1500ms"):
                    other.append(" → ".join(f"{v[key][count]} / {v[key]['count']}" for v in pair))
            other.extend(
                [
                    " → ".join(str(sum(len(v[key]["missed"]) for key in clocks)) for v in pair),
                    " → ".join(str(v["nodes_before_gc"]["max"]) for v in pair),
                    " → ".join(str(v["post_gc"]["present"]) for v in pair),
                ]
            )
            gaps.append("| " + " | ".join(other) + " |")
    return "\n".join(rows), "\n".join(gaps)


def test_both_rounds_published_without_pooling_or_rounding_first():
    page = (ROOT.parent / "performance.md").read_text(encoding="utf-8")
    for table in overview():
        assert page.count(table) == 1
