"""Render audited timing series from the P1.5 measurements archive. No network."""

import argparse
import json
from itertools import accumulate
from math import isfinite
from pathlib import Path

from .summary import continuous, local_load

PAUSES = (0, 1250, 1350, 1650, 1850, 2250)


def lines(path: Path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def load_series(rows: list[dict], workload: str):
    report = local_load(rows)
    if not report["completed"] or not rows[0]["local"] or report["workload"] != workload:
        raise ValueError("need a complete run with the specified workload and model")
    data = {}
    for phase in report["phases"]:
        group = [r for r in rows if r["phase"] == phase]
        frames = [r for r in group if r["kind"] == "frame"]
        if len(frames) != 120:
            raise ValueError("expected 120 frames")
        delays = [r["next_ms"] for r in frames]
        drift = list(accumulate((r["interval_ms"] - 1000 for r in frames[1:]), initial=0))
        ipc = [d + delays[0] - t for d, t in zip(drift, delays, strict=True)]
        for series, key in ((drift, "display"), (ipc, "ipc")):
            stats = report["cadence"][phase]
            if (
                series[-1] != stats[key + "_drift_ms"]
                or max(map(abs, series)) != stats["peak_abs_" + key + "_drift_ms"]
            ):
                raise ValueError("cadence did not reconcile")
        data[phase] = dict(
            display=drift,
            ipc=ipc,
            next=delays,
            files=group[-1]["files"],
            probes=group[-1]["probes"],
            overlap=report["overlap_frames"][phase],
        )
    return data


def suspended(rows: list[dict]):
    if len(rows) != len(PAUSES):
        raise ValueError("incomplete pause series")
    result = {}
    for row, pause in zip(rows, PAUSES, strict=True):
        gaps, drift, stopped = row["gaps_ms"], row["drift_ms"], row["stopped_ms"]
        if (
            row["pause_ms"] != pause
            or row["count"] != 18
            or len(gaps) != 17
            or len(drift) != 15
            or type(stopped) is not int
            or stopped < max(0, pause - 5)
            or (pause == 0 and stopped != 0)
            or not all(type(x) in (float, int) and isfinite(x) for x in gaps + drift)
            or min(gaps) <= 0
            or gaps[2] + 1 < stopped
        ):
            raise ValueError("invalid pause or samples")
        # The separately rounded drift and gaps can differ by at most 1.5 µs per step.
        for gap, before, after in zip(gaps[2:], [0, *drift[:-1]], drift, strict=True):
            if abs(after - before + 1000 - gap) > 0.00151:
                raise ValueError("inconsistent suspension measurements")
        result[pause] = dict(drift=[0, *drift], stopped=stopped)
    return result


def uninterrupted(rows: list[dict], mode: str):
    report = continuous(rows)
    if not report["completed"] or report["mode"] != mode:
        raise ValueError("need the entire session in the requested mode")
    ticks = [row for row in rows if row["kind"] == "tick"]
    drift = [(row["elapsed_us"] - i * 1_000_000) / 1000 for i, row in enumerate(ticks)]
    return drift


def render(folder: Path, include_full: bool):
    short = folder / "clock"
    loads = {
        key: load_series(lines(short / f"{key}.jsonl"), key.split("-")[1])
        for key in (
            "p14-preview",
            "first-preview",
            "final-preview",
            "first-compare",
            "final-compare",
        )
    }
    pauses = {
        key: suspended(lines(short / f"{key}.jsonl"))
        for key in ("first-1", "final-1", "final-2", "first-2")
    }
    long = {}
    frames = {}
    if include_full:
        for mode in ("bridge", "display"):
            long[mode] = {}
            for key in ("first", "final"):
                measured = lines(folder / "continuous" / f"{key}-{mode}.jsonl")
                long[mode][key] = uninterrupted(measured, mode)
                if mode == "display":
                    frames[key] = [
                        [row["ready_ms"], row["next_ms"]]
                        for row in measured
                        if row["kind"] == "tick"
                    ]
    data = dict(loads=loads, pauses=pauses, long=long, frames=frames)
    numbers = json.dumps(data, allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
    template = Path(__file__).with_name("cadence-report.html").read_text()
    head, marker, tail = template.partition('<script id="observations" type="application/json">')
    placeholder, end, rest = tail.partition("</script>")
    if not marker or not end or placeholder.strip() != "null":
        raise ValueError("missing chart template marker")
    return head + marker + numbers + end + rest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--continuous", action="store_true")
    args = parser.parse_args()
    args.output.write_text(render(args.folder, args.continuous))
