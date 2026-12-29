"""Validate a complete, isolated Linux research/playback run before summarizing."""

import argparse
import json
from itertools import pairwise
from math import ceil
from pathlib import Path
from statistics import median

SCENARIOS = ("limited", "normal", "unknown", "partial", "startup", "mismatch")
COUNTERS = ("processes", "pssKiB", "threads", "descriptors")
MAX_TICKS_PER_CYCLE = 59 - 8  # Playback starts at 14:32:08 and stops before 14:33.


def check(condition: bool, reason: str) -> None:
    if not condition:
        raise ValueError(reason)


def percentile95(values: list[int]) -> int:
    return sorted(values)[ceil(len(values) * 0.95) - 1]


def summarize(rows: list[dict]) -> dict:
    check(len(rows) >= 4 and rows[0]["phase"] == "start", "缺少启动或逐轮记录")
    rounds = rows[0]["rounds"]
    check(type(rounds) is int and 1 <= rounds <= 420 and len(rows) == rounds + 3, "轮数不符")
    idle = rows[1:-2]
    verified, closed = rows[-2:]
    check(
        verified["phase"] == "verified"
        and closed["phase"] == "closed"
        and verified["rounds"] == closed["rounds"] == rounds,
        "缺少历史核对或关闭记录",
    )
    check(
        all(type(row.get("ms")) is int for row in rows)
        and all(0 <= x["ms"] <= y["ms"] for x, y in pairwise(rows)),
        "计时缺失或倒退",
    )
    check(
        type(verified.get("archiveMs")) is int
        and 0 <= verified["archiveMs"] <= verified["ms"] - idle[-1]["ms"] + 1,
        "复读耗时与记录不符",
    )
    reports = released = settled = paid_fen = reconciled = ticks = 0
    for i, row in enumerate(idle):
        scenario = SCENARIOS[i % len(SCENARIOS)]
        paid = i % 7 == 0
        success = scenario not in ("partial", "mismatch")
        count = 2 if success else 1
        reports += 2 if success else 0
        released += int(scenario in ("limited", "startup"))
        settled += count
        paid_fen += 120 * count if paid else 0
        reconciled += int(scenario in ("unknown", "partial"))
        check(
            row["phase"] == "idle"
            and row["plan"] == i + 1
            and row["scenario"] == scenario
            and row["paid"] is paid
            and type(row.get("cycleMs")) is int
            and 0 < row["cycleMs"] <= row["ms"] - rows[i]["ms"] + 1
            and type(row.get("ticks")) is int
            and 0 < row["ticks"] - ticks <= MAX_TICKS_PER_CYCLE
            and all(type(row[key]) is int and row[key] > 0 for key in COUNTERS),
            f"第 {i + 1} 轮顺序、时钟或资源记录不全",
        )
        ticks = row["ticks"]
        expected = {
            "restarts": 1 + i // 24,
            "reports": reports,
            "released": released,
            "settled": settled,
            "paidFen": paid_fen,
            "ticks": ticks,
        }
        check(all(row[key] == n for key, n in expected.items()), f"第 {i + 1} 轮核账不符")
    totals = dict(expected, requests=settled + released, reconciled=reconciled)
    check(all(verified[key] == n for key, n in totals.items()), "复读核账不符")
    width = min(30, max(1, rounds // 2))
    counters = {}
    for key in (*COUNTERS, "cycleMs"):
        values = [row[key] for row in idle]
        counters[key] = {
            "min": min(values),
            "median": median(values),
            "p95": percentile95(values),
            "max": max(values),
            "first_window_median": median(values[:width]),
            "last_window_median": median(values[-width:]),
        }
    scenarios = {}
    for scenario in SCENARIOS:
        values = [row["cycleMs"] for row in idle if row["scenario"] == scenario]
        if values:
            scenarios[scenario] = dict(
                rounds=len(values), median_ms=median(values), p95_ms=percentile95(values)
            )
    # Use consecutive blocks so a brief peak does not disappear in first/last comparisons.
    blocks = []
    for start in range(0, rounds, 30):
        block = idle[start : start + 30]
        blocks.append(
            dict(
                first_plan=block[0]["plan"],
                last_plan=block[-1]["plan"],
                median_pss_kib=median(row["pssKiB"] for row in block),
            )
        )
    return dict(
        rounds=rounds,
        elapsed_ms=closed["ms"],
        archive_ms=verified["archiveMs"],
        window_rounds=width,
        counters=counters,
        scenarios=scenarios,
        pss_blocks=blocks,
        **totals,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jsonl", type=Path)
    rows = parser.parse_args().jsonl.read_text(encoding="utf-8").splitlines()
    print(json.dumps(summarize([json.loads(row) for row in rows]), indent=2))


if __name__ == "__main__":
    main()
