"""Decompose confirmation delay while keeping all observed restart records."""

import argparse
import json
from pathlib import Path
from statistics import median

from .http_mix import Record, summarize
from .paired_launch import VALUES, analyze, read_records


def diagnose(rows: list[Record], mode: str) -> Record:
    if (
        mode not in ("frame", "observe")
        or type(rows) is not list
        or len(rows) < 2
        or any(type(r) is not dict for r in rows)
        or rows[0].get("mode") != mode
    ):
        raise ValueError("incorrect observation mode")
    plain = [dict(r) for r in rows]
    del plain[0]["mode"]
    for r in plain[1:-1]:
        if r.keys() != VALUES | {"frame_us", "resume_us"}:
            raise ValueError("missing frame data")
        frame = r.pop("frame_us")
        resume = r.pop("resume_us")
        if (
            any(
                type(n) is not int or n <= 0
                for n in (frame, resume, r["welcome_us"], r["load_us"], r["total_us"])
            )
            or resume < max(frame, r["welcome_us"])
            or resume + r["load_us"] >= r["total_us"]
            or (mode == "frame" and frame != r["welcome_us"])
        ):
            raise ValueError("inconsistent observations")
    result = analyze(plain)
    data = []
    waiting = {}
    for arm in ("a", "b"):
        measured = [r for r in rows[3:-1] if r["arm"] == arm]
        for r in measured:
            data.extend(
                dict(name=arm + "." + name, status="ok", ms=value / 1000)
                for name, value in (
                    ("frame", r["frame_us"]),
                    ("visible", r["load_us"] + r["frame_us"]),
                    ("after", r["total_us"] - r["load_us"] - r["resume_us"]),
                    ("wait", r["resume_us"] - r["frame_us"]),
                )
            )
        if mode == "observe":
            slow = [r for r in measured if r["welcome_us"] > 1_000_000]
            waiting[arm] = dict(
                locator_first=sum(r["welcome_us"] < r["frame_us"] for r in measured),
                median_gap_ms=median(r["welcome_us"] - r["frame_us"] for r in measured) / 1000,
                slow=[r["pair"] for r in slow],
                frame_also_slow=[r["pair"] for r in slow if r["frame_us"] > 1_000_000],
                gap_over_400=[
                    r["pair"] for r in measured if r["welcome_us"] - r["frame_us"] > 400_000
                ],
            )
    return dict(mode=mode, result=result, stages=summarize(data), observed=waiting)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("mode", choices=("frame", "observe"))
    args = parser.parse_args()
    report = diagnose(read_records(args.path), args.mode)
    print(json.dumps(report, ensure_ascii=False, allow_nan=False))
    if not report["result"]["completed"]:
        raise SystemExit(1)
