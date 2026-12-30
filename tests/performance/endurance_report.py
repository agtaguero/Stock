"""Validate the five 8-hour runs and pack just fixed fields for offline inspection."""

import argparse
import hashlib
import json
from pathlib import Path

from .offline_page import with_data
from .summary import DURATION_MS, measurement_summary, soak

# These two P1.5 runs have the same workload but different scheduler builds.
RUNS = {
    "p14": ("P1.4", "ubuntu/soak", 0),
    "p15": ("P1.5", "ubuntu/first-soak", 1),
    "p15r": ("P1.5", "ubuntu/final-soak", 1),
    "p16": ("P1.6", "endurance/soak", 2),
    "p17": ("P1.7", "endurance/soak", 3),
}
PHASES = ("start", "playing", "multiple", "review", "idle", "end")
FLAGS = ("reviewFiles", "disclosures", "references")
FIELDS = (
    "ms",
    "cycle",
    "pssKiB",
    "threads",
    "descriptors",
    "processes",
    "subscriptions",
    "windows",
    "restarts",
    "secondary",
    "ticks",
)


def compact(rows: list[dict], saved: dict, workload: int) -> list[list[int]]:
    if not rows or workload not in range(4):
        raise ValueError("unknown session")
    flags = tuple(rows[0].get(k, False) for k in FLAGS)
    if flags != tuple(i < workload for i in range(3)):
        raise ValueError("different workload")
    stats = soak(rows)
    if not stats["completed_8h"] or stats["cycles"] != 480:
        raise ValueError("expected 480 complete one-minute cycles and a clean shutdown")
    if not DURATION_MS <= rows[-1]["ms"] < DURATION_MS + 60_000:
        raise ValueError("unexpected shutdown time")
    if workload == 0:
        # P1.4 predates these two fields. All other summary fields must still match.
        del stats["review_files"], stats["verified_file_reviews"]
    if stats != saved:
        raise ValueError("mismatched summary")
    result = []
    cycle = 0
    for row in rows[:-1]:
        phase = PHASES.index(row["phase"])
        if phase == 1:
            cycle += 1
        completed = cycle - int(phase == 1)
        values = [row[key] for key in FIELDS]
        if any(type(x) is not int or not 0 <= x < 2**53 for x in values):
            raise ValueError("bad sample counter")
        if (
            row["cycle"] != cycle
            or row["restarts"] != (completed + 19) // 20
            or row["secondary"] != (completed + 4) // 5
            or row["ticks"] != 30 * completed
        ):
            raise ValueError("counter drift between observations")
        result.append([phase, *values])
    return result


def collect(root: Path) -> dict[str, list[list[int]]]:
    records = {}
    seen: set[bytes] = set()
    for key, (version, relative, workload) in RUNS.items():
        path = root / f"Stock-{version}-measurements" / relative
        rows = [json.loads(r) for r in path.with_suffix(".jsonl").read_bytes().splitlines()]
        saved = json.loads(measurement_summary(path, version).read_bytes())
        data = compact(rows, saved, workload)
        digest = hashlib.sha256(json.dumps(data).encode()).digest()
        if digest in seen:
            raise ValueError("a trace was reused")
        seen.add(digest)
        records[key] = data
    return records


def render(folder: Path) -> str:
    return with_data(
        Path(__file__).with_name("endurance-report.html"), "__SAMPLES__", collect(folder)
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    page = render(args.folder)
    with args.output.open("x", encoding="utf-8", newline="\n") as file:
        file.write(page)
