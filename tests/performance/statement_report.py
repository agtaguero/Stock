"""Offline comparison of matched 1,200-pair replays. Only counters enter the page."""

import argparse
import json
from pathlib import Path
from statistics import median

from .http_mix import Record
from .offline_page import with_data
from .statement_memory import analyze

# The actual order is retained. Both installed versions have a separate experiment.
BLOCKS = (
    ("a1", "b1", "b2", "a2"),
    ("a3", "c1", "c2", "a4"),
    ("p1", "q1", "q2", "p2"),
)
METRICS = ("pssKiB", "rendererKiB", "mainKiB", "heapKiB")
_TEMPLATE = Path(__file__).with_name("statement-report.html")


def compact(rows: list[Record], *, payload: str) -> Record:
    """Keep an initial point, 60 consecutive batches and 5 quiet samples."""
    report = analyze(rows)
    if report["format"] != "disclosures" or report["pairs"] != 1200 or report["payload"] != payload:
        raise ValueError("unexpected type, replay length or source")
    samples = rows[1:-1]
    return {
        "samples": [
            [
                row["elapsed_ms"] - samples[0]["elapsed_ms"],
                *[row[name] for name in METRICS],
                median(row["times"]) if row["kind"] == "batch" else None,
            ]
            for row in samples
        ],
        "time": [report["times_ms"][k] for k in ("median", "p95", "high")],
    }


def render(folder: Path, *, installed: bool = False) -> str:
    data = {}
    seen = set()
    for block in BLOCKS[: 3 if installed else 2]:
        for name in block:
            source = folder / (name + ".jsonl")
            info = source.stat()
            identity = (info.st_dev, info.st_ino)
            if identity in seen:
                raise ValueError("one log used twice")
            seen.add(identity)
            rows = [json.loads(s) for s in source.read_text(encoding="utf-8").splitlines()]
            data[name] = compact(rows, payload="object" if name[0] in "ap" else "string")
    return with_data(_TEMPLATE, "__SERIES__", data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--installed", action="store_true")
    args = parser.parse_args()
    page = render(args.folder, installed=args.installed)
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        output.write(page)
