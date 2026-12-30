"""Compare two full installations at both input rhythms, keeping the repeat separate."""

import argparse
import csv
import json
from pathlib import Path
from typing import TextIO

from .statement_ui import analyze

ROUNDS = ("a1", "b1", "b2", "a2", "b3", "a3", "a4", "b4")
BLOCKS = ("visible", "visible-repeat")
STAGES = ("visible", "cleared")
MEMORY = ("pssKiB", "rendererKiB", "heapKiB")


def export(root: Path, stream: TextIO) -> dict:
    result = {}
    seen = set()
    table = []
    for block in BLOCKS:
        result[block] = {}
        for run in ROUNDS:
            path = root / block / (run + ".jsonl")
            records = [json.loads(s) for s in path.read_bytes().splitlines()]
            report = analyze(records)
            step = 0 if run in ROUNDS[:4] else 3000
            if (
                not report["completed"]
                or report["step_ms"] != step
                or report != json.loads(path.with_suffix(".json").read_bytes())
            ):
                raise ValueError("full series, timing and matching summary required")
            pairs = [r for r in records if r["kind"] == "pair"]
            signature = tuple((r["at"], r["total"]) for r in pairs)
            if signature in seen:
                raise ValueError("repeated trace")
            seen.add(signature)
            samples = {(r["index"], r["kind"]): r for r in records if r["kind"] in STAGES}
            result[block][run] = dict(
                active_ms=report["active_ms"],
                peak_pss_kib=max(r["pssKiB"] for r in samples.values()),
                idle_pss_kib=report["points"]["rest_60"]["pssKiB"],
            )
            for job in pairs:
                idx = job["index"]
                table.append(
                    [
                        block,
                        run,
                        "P1.6" if run[0] == "a" else "P1.7",
                        step,
                        idx,
                        job["target"] + 2,
                        job["at"],
                        job["first"],
                        job["second"],
                        job["displayed"],
                        job["clear"],
                        job["observer"],
                        job["total"] - job["observer"],
                        job["total"],
                        *(samples.get((idx, stage), {}).get(k) for stage in STAGES for k in MEMORY),
                    ]
                )
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(
        [
            "block",
            "run",
            "version",
            "step_ms",
            "pair",
            "csv_row",
            "start_ms",
            "first_ms",
            "second_ms",
            "displayed_ms",
            "clear_ms",
            "observer_ms",
            "active_ms",
            "total_ms",
            *(stage + "_" + k for stage in STAGES for k in MEMORY),
        ]
    )
    writer.writerows(table)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--csv", type=Path, required=True)
    args = parser.parse_args()
    with args.csv.open("x", encoding="utf-8", newline="") as f:
        print(json.dumps(export(args.root, f), indent=2))


if __name__ == "__main__":
    main()
