"""Validate a complete, isolated Linux research/playback run before summarizing."""

import argparse
import json
from itertools import pairwise
from math import ceil
from pathlib import Path
from statistics import median

SCENARIOS = ("limited", "normal", "unknown", "partial", "startup", "mismatch")
COUNTERS = ("processes", "pssKiB", "threads", "descriptors")


def check(condition: bool, reason: str) -> None:
    if not condition:
        raise ValueError(reason)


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
    check(all(0 <= x["ms"] <= y["ms"] for x, y in pairwise(rows)), "计时倒退")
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
            and row["cycleMs"] > 0
            and row["ticks"] > ticks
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
            "p95": sorted(values)[ceil(rounds * 0.95) - 1],
            "max": max(values),
            "first_window_median": median(values[:width]),
            "last_window_median": median(values[-width:]),
        }
    return dict(
        rounds=rounds,
        elapsed_ms=closed["ms"],
        archive_ms=verified["archiveMs"],
        window_rounds=width,
        counters=counters,
        **totals,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jsonl", type=Path)
    rows = parser.parse_args().jsonl.read_text(encoding="utf-8").splitlines()
    print(json.dumps(summarize([json.loads(row) for row in rows]), indent=2))


if __name__ == "__main__":
    main()
