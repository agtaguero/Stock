"""Rebuild the fixed ABBA comparison with and without renderer observation."""

import argparse
import csv
import json
from pathlib import Path
from typing import TextIO

from .http_mix import Record, summarize
from .renderer_timing import EVENTS, align
from .summary import local_load

ORDER = ("a1", "b1", "b2", "a2")
PHASES = ("quiet", "file", "both", "model")
FIELDS = (
    "round",
    "phase",
    "file",
    "model",
    "sequence",
    "sent",
    "until_ready",
    "next_frame",
    "total",
)
TIMES = tuple(x + tail for x in EVENTS for tail in ("", "_before", "_after"))


def phase_frames(rows: list[Record], tag: str, phase: str) -> list[Record]:
    records = [r for r in rows if r["phase"] == phase]
    frames = [r for r in records if r["kind"] == "frame"]
    end = records[-1]
    if len(frames) != 120:
        raise ValueError("expected exactly 120 consecutive ticks")
    items = align(end.get("timeline"), frames, end["observation"]["duration_ms"])
    return [
        {"round": tag, "phase": phase, "file": int(r["file"]), "model": int(r["model"]), **sample}
        for sample, r in zip(items, frames, strict=True)
    ]


def compare(path: Path) -> tuple[Record, list[Record]]:
    """Validate flags, original logs and complete samples before comparing the four runs."""
    report = {}
    frames = []
    seen = set()
    for tag in ORDER:
        rows = [
            json.loads(line)
            for line in (path / f"{tag}.jsonl").read_text(encoding="utf-8").splitlines()
        ]
        measured = local_load(rows)
        observed = tag.startswith("b")
        if (
            not measured["completed"]
            or measured["workload"] != "disclosures"
            or measured["phases"] != list(PHASES)
            or "process_observations" not in measured
            or ("renderer_timing" in measured) != observed
            or rows[0]["samples"] != 120
            or rows[0]["bytes"] != 350376
        ):
            raise ValueError(f"unexpected workload or collection flags for {tag}")
        phases = {}
        series = []
        for phase in PHASES:
            batch = phase_frames(rows, tag, phase)
            frames.extend(batch)
            series.extend((s["sent"], s["until_ready"], s["total"]) for s in batch)
            record = next(r for r in rows if r["phase"] == phase and r["kind"] == "complete")
            process = measured["process_observations"][phase]
            phases[phase] = {
                "pairs": record["files"],
                "probes": record["probes"],
                "pairs_per_minute": round(60000 * record["files"] / process["duration_ms"], 2),
                "process": process,
                **({"events": measured["renderer_timing"][phase]} if observed else {}),
            }
        signature = tuple(series)
        if signature in seen:
            raise ValueError("duplicate frame series")
        seen.add(signature)
        report[tag] = phases
    groups = {}
    for role in ("a", "b"):
        subset = [r for r in frames if r["round"][0] == role]
        for phase in (*PHASES, "files", "all"):
            batch = [
                s
                for s in subset
                if s["phase"] == phase
                or phase == "all"
                or (phase == "files" and s["phase"] in ("file", "both"))
            ]
            data = summarize([dict(name="frame", status="ok", ms=s["total"]) for s in batch])
            group = {"summary": data["frame"]}
            for label, boundary in [("all", -1), ("over_50", 50), ("over_200", 200)]:
                selected = [row for row in batch if row["total"] > boundary]
                counts = {"frames": len(selected)}
                if role == "b":
                    counts.update({key: sum(r[key] >= 5 for r in selected) for key in TIMES})
                    counts["either_gc"] = sum(r["minor"] >= 5 or r["major"] >= 5 for r in selected)
                    counts["neither"] = sum(all(r[k] < 5 for k in EVENTS) for r in selected)
                group[label] = counts
            groups[f"{role}.{phase}"] = group
    return {"rounds": report, "groups": groups}, frames


def write_csv(rows: list[Record], out: TextIO) -> None:
    writer = csv.DictWriter(out, fieldnames=(*FIELDS, *TIMES), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("measurements", type=Path)
    parser.add_argument("--csv", type=Path)
    args = parser.parse_args()
    report, frames = compare(args.measurements)
    if args.csv:
        with args.csv.open("x", encoding="utf-8", newline="") as file:
            write_csv(frames, file)
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
