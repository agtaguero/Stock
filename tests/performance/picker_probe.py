"""Reconcile paired observations of synthetic file inputs after their dialog closes."""

import argparse
import csv
import json
from pathlib import Path
from typing import TextIO

ORDER = {"a1": "buffer", "b1": "inline", "c": "held", "b2": "inline", "a2": "buffer"}
STEPS = (("start", 0), ("closed", 4), ("closed", 12), ("released", 12))
NUMBERS = (
    "pairs",
    "observed",
    "held",
    "present",
    "attached",
    "dialogs",
    "documents",
    "nodes",
    "listeners",
    "heapKiB",
)


def require(ok):
    if not ok:
        raise ValueError("inconsistent picker observations")


def soak_observations(rows: list[dict]) -> dict:
    """Keep an ordinary historical soak unchanged. A tracked run has a distinct summary."""
    if not any("picker" in row or "pickers" in row for row in rows):
        return {}
    mode = rows[0].get("picker")
    require(mode in ("buffer", "inline") and rows[0].get("references") is True)
    require(rows[-1]["phase"] == "closed")
    observations = 0
    for i, row in enumerate(rows):
        require(("picker" in row) == (i == 0))
        checkpoint = row["phase"] == "idle" and (row["cycle"] - 1) % 5 == 0
        require(("pickers" in row) == (checkpoint or i == len(rows) - 1))
        if "pickers" not in row:
            continue
        if checkpoint:
            observations += 1
        data = row["pickers"]
        require(type(data) is dict and set(data) == set(NUMBERS[1:]))
        require(all(type(n) is int and 0 <= n < 2**32 for n in data.values()))
        require(data["held"] == data["attached"] == data["dialogs"] == 0)
        require(data["present"] <= data["observed"] == observations)
        require(all(data[k] > 0 for k in ("documents", "nodes", "listeners", "heapKiB")))
    require(observations > 0)
    return {
        "picker_observations": {
            "method": mode,
            "readings": observations,
            "after_end": rows[-1]["pickers"],
        }
    }


def observations(folder: Path) -> list[dict]:
    output = []
    seen: set[bytes] = set()
    for run, mode in ORDER.items():
        raw = (folder / (run + ".jsonl")).read_bytes()
        require(raw not in seen)
        seen.add(raw)
        rows = [json.loads(s) for s in raw.splitlines()]
        require(len(rows) == len(STEPS) + 1 and all(type(row) is dict for row in rows))
        require(rows[-1] == {"kind": "closed", "pairs": 12, "editions": 0})
        require(all(type(rows[-1][k]) is int for k in ("pairs", "editions")))
        for row, (stage, n) in zip(rows[:-1], STEPS, strict=True):
            require(set(row) == {"method", "stage", *NUMBERS})
            require(all(type(row[k]) is int and 0 <= row[k] < 2**32 for k in NUMBERS))
            require(row["method"] == mode and row["stage"] == stage)
            require(row["pairs"] == row["observed"] == n)
            require(row["dialogs"] == row["attached"] == 0)
            require(row["held"] == (n if mode == "held" and stage == "closed" else 0))
            require(row["held"] <= row["present"] <= n)
            require(all(row[k] > 0 for k in ("documents", "nodes", "listeners", "heapKiB")))
            output.append({"run": run, **row})
    return output


def export(folder: Path, stream: TextIO) -> None:
    rows = observations(folder)
    writer = csv.DictWriter(
        stream, fieldnames=("run", "method", "stage", *NUMBERS), lineterminator="\n"
    )
    writer.writeheader()
    writer.writerows(rows)


if __name__ == "__main__":
    import io

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("csv", type=Path)
    args = parser.parse_args()
    try:
        result = io.StringIO(newline="")
        export(args.folder, result)
        with args.csv.open("x", encoding="utf-8", newline="") as handle:
            handle.write(result.getvalue())
    except (ValueError, OSError, TypeError) as exc:
        parser.error(str(exc))
