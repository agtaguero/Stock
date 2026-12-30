"""Split validated visible updates and inspect nearby, independently recorded sessions.

Only an exploratory alignment. The clocks in the traces are relative. A filesystem
write is neither an IPC timestamp nor proof that two processes were blocked together.
"""

import argparse
import csv
import hashlib
import io
import json
from bisect import bisect_left, bisect_right
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from statistics import median

from .summary import continuous, measurement_summary

RUNS = {
    "p15": ("P1.5", "continuous/first-"),
    "p15r": ("P1.5", "continuous/final-"),
    "p16": ("P1.6", "endurance/"),
    "p17": ("P1.7", "endurance/"),
}
RANGES = (2, 5, 10)
SLOW_MS = 200
LONG_US = 1_500_000
WATCH_US = 1_250_000


def load(root: Path) -> dict[str, list[dict]]:
    sessions = {}
    seen = set()
    for key, (version, prefix) in RUNS.items():
        for mode in ("display", "bridge"):
            path = root / f"Stock-{version}-measurements" / (prefix + mode)
            rows = [json.loads(r) for r in path.with_suffix(".jsonl").read_bytes().splitlines()]
            saved = json.loads(measurement_summary(path, version).read_bytes())
            stats = continuous(rows)
            if not stats["completed"] or stats["mode"] != mode or stats != saved:
                raise ValueError("missing full run or mismatched summary")
            ticks = [r for r in rows if r["kind"] == "tick"]
            signature = hashlib.sha256(
                json.dumps([r["elapsed_us"] for r in ticks]).encode()
            ).digest()
            if signature in seen:
                raise ValueError("repeated clock")
            seen.add(signature)
            sessions[f"{key}-{mode}"] = ticks
    return sessions


def phase(tick: dict) -> str:
    if tick["next_ms"] <= SLOW_MS:
        return "within"
    before = tick["ready_ms"] > SLOW_MS
    after = tick["next_ms"] - tick["ready_ms"] > SLOW_MS
    if before and after:
        return "both"
    if before:
        return "before"
    return "after" if after else "combined"


def split(ticks: list[dict]) -> dict:
    counts = Counter(phase(t) for t in ticks)
    slow = [t for t in ticks if t["next_ms"] > SLOW_MS]
    wide = [t for t in ticks if (t["gap_us"] or 0) > LONG_US]
    return {
        "ticks": len(ticks),
        "slow": len(slow),
        **{k: counts[k] for k in ("before", "after", "both", "combined")},
        "second_longer_among_slow": sum(t["next_ms"] > 2 * t["ready_ms"] for t in slow),
        "wide": len(wide),
        "slow_and_wide": sum(t["next_ms"] > SLOW_MS for t in wide),
    }


@dataclass(frozen=True)
class Relative:
    ticks: list[dict]
    clock: list[int]
    spread_us: int

    def around(self, center: int, seconds: int) -> list[dict] | None:
        radius = seconds * 1_000_000
        a, b = center - radius, center + radius
        if a < self.clock[0] or b > self.clock[-1]:
            return None
        return self.ticks[bisect_left(self.clock, a) : bisect_right(self.clock, b)]


def align(ticks: list[dict], marks: list[list[int]], *, display: bool) -> Relative:
    """Each marker contains sequence, elapsed microseconds and relative write milliseconds."""
    if not isinstance(marks, list) or len(marks) != (1 if display else 3):
        raise ValueError("wrong number of observations")
    starts = []
    prev = 0
    for entry in marks:
        if not isinstance(entry, list) or len(entry) != 3 or any(type(x) is not int for x in entry):
            raise ValueError("invalid observation")
        seq, elapsed, write = entry
        i = seq - ticks[0]["sequence"]
        if (
            not 0 <= i < len(ticks)
            or seq <= prev
            or ticks[i]["sequence"] != seq
            or ticks[i]["elapsed_us"] != elapsed
            or (display and i != len(ticks) - 1)
        ):
            raise ValueError("observation does not match trace")
        starts.append(write * 1000 - elapsed)
        prev = seq
    spread = max(starts) - min(starts)
    if spread > 100_000:
        raise ValueError("inconsistent approximate alignment")
    start = int(median(starts))
    return Relative(ticks, [start + r["elapsed_us"] for r in ticks], spread)


def nearby(bridges: list[Relative], other: Relative, center: int, radius: int) -> tuple:
    # Endpoints only. An incomplete window is never counted as a fast one.
    peaks = []
    for session in bridges:
        rows = session.around(center, radius)
        peaks.append(
            max((r["gap_us"] for r in rows or [] if r["gap_us"] is not None), default=None)
        )
    prior = other.around(center, radius)
    return peaks, max((r["next_ms"] for r in prior), default=None) if prior else None


def measure(
    sessions: dict[str, list[dict]], marks: dict, *, full: bool = False
) -> tuple[dict, str]:
    keys = [f"{k}-bridge" for k in RUNS]
    if set(marks) != {*keys, "p16-display", "p17-display"}:
        raise ValueError("wrong alignment sessions")
    joined = {
        key: align(sessions[key], marks[key], display=key.endswith("-display")) for key in marks
    }
    if joined["p17-display"].clock[-1] != 0:
        raise ValueError("wrong reference")
    bridges = [joined[k] for k in keys]
    visible = joined["p17-display"]
    other = joined["p16-display"]
    counts = {f"{radius}s": {"slow": Counter(), "other": Counter()} for radius in RANGES}
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(
        [
            "run",
            "sequence",
            "demo_time",
            "before_ms",
            "after_ms",
            "total_ms",
            "phase",
            "frame_gap_us",
            "over_1500ms",
            "next_gap_us",
            *(f"{k}_max_gap_5s_us" for k in RUNS),
            "p16_max_display_5s_ms",
        ]
    )
    for key in RUNS:
        frames = sessions[key + "-display"]
        for i, t in enumerate(frames):
            slow = t["next_ms"] > SLOW_MS
            wide = (t["gap_us"] or 0) > LONG_US
            fields = [None] * (len(bridges) + 1)
            if key == "p17":
                for radius in RANGES:
                    peaks, other_next = nearby(bridges, other, visible.clock[i], radius)
                    c = counts[f"{radius}s"]["slow" if slow else "other"]
                    c["windows"] += 1
                    if None not in peaks:
                        c["four"] += 1
                        c["any_over_1250"] += int(max(peaks) > WATCH_US)
                        c["any_over_1500"] += int(max(peaks) > LONG_US)
                    if other_next is not None:
                        c["prior"] += 1
                        c["prior_slow"] += int(other_next > SLOW_MS)
                    if radius == 5:
                        fields = [*peaks, other_next]
            if full or slow or wide:
                hour, rem = divmod(34200 + t["sequence"], 3600)
                writer.writerow(
                    [
                        key,
                        t["sequence"],
                        f"{hour:02}:{rem // 60:02}:{rem % 60:02}",
                        t["ready_ms"],
                        t["next_ms"] - t["ready_ms"],
                        t["next_ms"],
                        phase(t),
                        t["gap_us"],
                        int(wide),
                        frames[i + 1]["gap_us"] if i + 1 < len(frames) else None,
                        *fields,
                    ]
                )
    report = {
        "display": {key: split(sessions[key + "-display"]) for key in RUNS},
        "spread_us": {k: joined[k].spread_us for k in keys},
        "nearby": counts,
    }
    return report, out.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="parent of the unpacked measurement directories")
    parser.add_argument("marks", type=Path, help="the dated observation file for this run")
    parser.add_argument("--csv", type=Path, help="new file, exception rows by default")
    parser.add_argument("--all", action="store_true", help="keep ordinary frames in the CSV too")
    args = parser.parse_args()
    info, table = measure(load(args.folder), json.loads(args.marks.read_bytes()), full=args.all)
    if args.csv:
        with args.csv.open("x", encoding="utf-8", newline="") as file:
            file.write(table)
    print(json.dumps(info, indent=2))


if __name__ == "__main__":
    main()
