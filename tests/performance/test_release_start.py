"""Rebuild the published comparisons from the six digest-locked runs."""

from hashlib import sha256
from pathlib import Path
from statistics import median

from .paired_launch import FIELDS, analyze, read_records

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19"
DIGESTS = {
    "1-p18-p19": "f3e47dcfe834794cb98a8f84bc8ffc24510765f9f35762d548712dd270cda4b0",
    "1-p19-p191": "da6992b625896f5243d00f91cb20f1b1a74343970a9c6cee5b594dc45c48ec7c",
    "1-p191-p192": "79fedfb73a982c57468fc3223f27dafaff0473031ac333f50e7c4a54166f6f45",
    "2-p18-p19": "84a7353593d2de464547f40ec666218fd666ef3ee99ef6f2aa7699df32a8dfb1",
    "2-p19-p191": "e4318471edbe49488e3d011193c30621f6fb63b667976167b47efd64c04e6d40",
    "2-p191-p192": "b772b24628b583cea390e6f2134d3142dfb2161531a996b5dd999dbc767b26db",
}
NAMES = {"p18": "1.8", "p19": "1.9", "p191": "1.9.1", "p192": "1.9.2"}


def tables():
    main = [
        "| 轮次与记录 | 版本 A → B | 初始化 A / B | A 的中位 / P95 / 最大 | B 的中位 / P95 / 最大 | B 快 / 慢 |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ]
    paired = [
        "| 轮次 | A → B | 总差 | AB | BA | 文档 | 空自选 | 搜索 |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    stages = [
        "| 轮次 | A → B | 版本 | 至文档就绪 | 再到空自选 | 再到搜索结果 |",
        "| --- | --- | --- | ---: | ---: | ---: |",
    ]
    for key, expected in DIGESTS.items():
        rnd, a, b = key.split("-")
        name = f"{NAMES[a]} → {NAMES[b]}"
        path = ROOT / "performance" / f"pairs-{key}.jsonl"
        assert sha256(path.read_bytes()).hexdigest() == expected
        rows = read_records(path)
        data = analyze(rows)
        assert data["completed"] and data["pairs"] == 100
        assert data["over_5s"] == {"a": 0, "b": 0}
        assert data["b_faster"] + data["b_slower"] == 100
        cells = {}
        for arm, version in (("a", a), ("b", b)):
            for phase in FIELDS:
                stats = data["summary"][arm + "." + phase]
                cells[arm, phase] = " / ".join(
                    f"{stats[k + '_ms']:.1f}" for k in ("median", "p95", "max")
                )
            parts = " | ".join(cells[arm, phase] for phase in FIELDS[:-1])
            stages.append(f"| {rnd} | {name} | {NAMES[version]} | {parts} |")
        first = data["initial_ms"]
        main.append(
            f"| [{rnd}](performance/{path.name}) | {name} | {first['a']:.1f} / {first['b']:.1f} | "
            f"{cells['a', 'total']} | {cells['b', 'total']} | {data['b_faster']} / {data['b_slower']} |"
        )
        order = data["by_order_ms"]
        diff = []
        for field in FIELDS:
            series = [[v[field + "_us"] for v in rows[3:-1] if v["arm"] == arm] for arm in "ab"]
            diff.append(median(y - x for x, y in zip(*series, strict=True)) / 1000)
        assert abs(data["paired_median_ms"] - diff[-1]) < 1e-9
        result = " | ".join(f"{d:+.2f}" for d in (diff[-1], order["ab"], order["ba"], *diff[:-1]))
        paired.append(f"| {rnd} | {name} | {result} |")
    return ["\n".join(t) for t in (main, paired, stages)]


def test_published_totals_order_and_each_stage_match_all_six_runs():
    report = (ROOT / "release-start.md").read_text(encoding="utf-8")
    for block in tables():
        assert report.count(block) == 1


def test_slow_observations_are_preserved_in_the_measured_phases():
    def tail(key, arm, field):
        return [
            r["pair"]
            for r in read_records(ROOT / "performance" / f"pairs-{key}.jsonl")[3:-1]
            if r["arm"] == arm and r[field] > (1_000_000 if field == "welcome_us" else 800_000)
        ]

    assert tail("1-p18-p19", "a", "welcome_us") == [7, 8]
    assert tail("2-p18-p19", "b", "welcome_us") == [15, 17, 21, 22, 77, 88, 95]
    assert tail("1-p191-p192", "b", "load_us") == [7]


if __name__ == "__main__":
    print("\n\n".join(tables()))
