"""Recompute the separate 100-pair run after both desktop trials."""

from hashlib import sha256
from pathlib import Path
from statistics import median

from .paired_launch import FIELDS, analyze, read_records

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
SOURCE = ROOT / "pairs-local.jsonl"
DOC = ROOT / "local-startup.md"
DIGEST = "ac9a3b1cecbeb5dd30eb04557a7ce9dbb8dfd3164a6b3781714763204bc1ccbd"


def tables():
    assert sha256(SOURCE.read_bytes()).hexdigest() == DIGEST
    rows = read_records(SOURCE)
    data = analyze(rows)
    assert data["completed"] and data["pairs"] == 100
    header = [
        "| 版本 | 初始化 | 文档加载 | 再到空自选 | 再到正确搜索结果 | 合计 | 合计超五秒 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for arm, name in (("a", "P1.8"), ("b", "P1.9")):
        cells = [name, f"{data['initial_ms'][arm]:.1f}"]
        for field in FIELDS:
            sample = data["summary"][arm + "." + field]
            cells.append(
                " / ".join(f"{sample[stat + '_ms']:.1f}" for stat in ("median", "p95", "max"))
            )
        cells.append(str(data["over_5s"][arm]))
        header.append("| " + " | ".join(cells) + " |")
    group = [
        "| P1.9 减 P1.8 | 对数 | 文档加载 | 再到空自选 | 再到正确搜索结果 | 合计 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    ordered = list(zip(rows[3:-1:2], rows[4:-1:2], strict=True))
    for prefix, label in (("", "全部"), ("ab", "先 P1.8"), ("ba", "先 P1.9")):
        pairs = [
            {r["arm"]: r for r in (left, right)}
            for left, right in ordered
            if not prefix or left["arm"] + right["arm"] == prefix
        ]
        assert len(pairs) == (50 if prefix else 100)
        cells = [label, str(len(pairs))]
        for field in FIELDS:
            delta = [p["b"][field + "_us"] - p["a"][field + "_us"] for p in pairs]
            fast = sum(d < 0 for d in delta)
            slow = sum(d > 0 for d in delta)
            middle = median(delta) / 1000
            if field == "total":
                common = data["by_order_ms"][prefix] if prefix else data["paired_median_ms"]
                assert abs(middle - common) < 1e-6
                if not prefix:
                    assert (fast, slow) == (data["b_faster"], data["b_slower"])
            cells.append(f"{middle:+.2f} · {fast} / {slow} / {len(delta) - fast - slow}")
        group.append("| " + " | ".join(cells) + " |")
    return "\n".join(header), "\n".join(group)


def test_local_restarts_with_no_overlapping_eight_hour_runs():
    doc = DOC.read_text(encoding="utf-8")
    for table in tables():
        assert doc.count(table) == 1
    assert DIGEST in doc
