"""Lossless numeric export and comparison of the two simultaneous P1.7 picker runs."""

import argparse
import csv
import hashlib
import io
import json
import re
from pathlib import Path
from statistics import median

from .endurance_report import FLAGS, PHASES
from .offline_page import with_data
from .picker_probe import NUMBERS
from .summary import soak

METHODS = ("buffer", "inline")
CLOCK = ("ms", "cycle", "restarts", "secondary", "ticks")
SYSTEM = ("windows", "processes", "pssKiB", "threads", "descriptors", "subscriptions")
DETAILS = dict(
    referenceRows=20000,
    discrepancies=5000,
    missingReferences=5000,
    differenceExamples=6,
    statementRows=4000,
    comparedFields=5,
)
PICKERS = NUMBERS[1:]
HEADER = ("method", "phase", *CLOCK, *SYSTEM, *PICKERS)
# One start, 480 playing, 96 (multiple + review), 480 idle, end, closed.
LENGTH = 1155
WINDOWS = {"after_warmup": (6, 35), "last_30": (451, 480), "earlier_30": (445, 474)}
Row = dict
Runs = dict[str, list[Row]]


def require(ok: bool, message: str = "invalid paired observation"):
    if not ok:
        raise ValueError(message)


def numeric(raw: str) -> int:
    require(
        isinstance(raw, str) and bool(re.fullmatch(r"0|[1-9][0-9]{0,9}", raw)), "invalid counter"
    )
    return int(raw)


def restore(method: str, phase: str, cells: dict) -> Row:
    """Constant flags, review attestations and idle state come from the fixed protocol."""
    require(method in METHODS and phase in (*PHASES, "closed"))
    row = {"phase": phase}
    if phase == "start":
        row.update(dict.fromkeys(FLAGS, True))
        row["picker"] = method
    if phase == "review":
        row.update(DETAILS)
    row.update({k: numeric(cells[k]) for k in CLOCK})
    if phase != "closed":
        row.update({k: numeric(cells[k]) for k in SYSTEM})
        row["workerBusy"] = False
    else:
        require(all(cells[k] == "" for k in SYSTEM))
    if phase == "closed" or (phase == "idle" and row["cycle"] % 5 == 1):
        row["pickers"] = {k: numeric(cells[k]) for k in PICKERS}
    else:
        require(all(cells[k] == "" for k in PICKERS))
    return row


def serialized(rows: list[Row]) -> bytes:
    return b"".join(
        (json.dumps(item, separators=(",", ":"), allow_nan=False) + "\n").encode() for item in rows
    )


def check(method: str, rows: list[Row]) -> None:
    require(len(rows) == LENGTH, "expected 480 complete cycles")
    require(rows[0].get("picker") == method)
    info = soak(rows)
    require(info["completed_8h"] and info["cycles"] == 480, "incomplete eight-hour run")
    require(
        info["reference_previews"]
        == info["disclosure_comparisons"]
        == info["picker_observations"]["readings"]
        == 96
    )
    require(info["restarts"] == 24 and info["secondary"] == 96)
    # Every intermediate counter is also checked. Extra simulated seconds,
    # if present, are kept and counted rather than rounded to the target.
    idle = [r for r in rows if r["phase"] == "idle"]
    ticks = [0] + [r["ticks"] for r in idle]
    require(
        all(30 <= b - a <= 51 for a, b in zip(ticks[:-1], ticks[1:], strict=True)),
        "unexpected playback increment",
    )
    cycle = 0
    for row in rows:
        playing = row["phase"] == "playing"
        cycle += int(playing)
        done = cycle - int(playing)
        require(row["cycle"] == cycle and row["ticks"] == ticks[done])
        require(row["restarts"] == (done + 19) // 20 and row["secondary"] == (done + 4) // 5)


def to_csv(runs: Runs) -> bytes:
    require(set(runs) == set(METHODS))
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=HEADER, lineterminator="\n")
    writer.writeheader()
    for method in METHODS:
        rows = runs[method]
        for row in rows:
            require(isinstance(row, dict) and isinstance(row.get("pickers", {}), dict))
            values = {**row, **row.get("pickers", {})}
            flat = {k: str(values.get(k, "")) for k in HEADER[2:]}
            restored = restore(method, row.get("phase", ""), flat)
            # The CSV must regenerate exactly what Node wrote. No arbitrary
            # strings, extra fields, duplicate keys or coerced values survive.
            require(
                serialized([restored]) == serialized([row]), "unrecognized field, type or order"
            )
            writer.writerow({"method": method, "phase": row["phase"], **flat})
        check(method, rows)
    return stream.getvalue().encode("ascii")


def from_csv(raw: bytes) -> Runs:
    require(0 < len(raw) <= 500_000, "unexpected CSV size")
    reader = csv.DictReader(io.StringIO(raw.decode("ascii"), newline=""))
    require(tuple(reader.fieldnames or ()) == HEADER, "unexpected columns")
    runs: Runs = {m: [] for m in METHODS}
    for item in reader:
        require(None not in item and item["method"] in METHODS)
        row = restore(item["method"], item["phase"], item)
        runs[item["method"]].append(row)
    require(to_csv(runs) == raw, "noncanonical CSV or unexpected order")
    return runs


def load(folder: Path) -> Runs:
    runs: Runs = {}
    for m in METHODS:
        file = folder / (m + ".jsonl")
        require(not file.is_symlink() and file.is_file() and 0 < file.stat().st_size <= 1_000_000)
        data = file.read_bytes()
        rows = [json.loads(line) for line in data.splitlines()]
        require(serialized(rows) == data, "unexpected JSONL encoding or duplicate field")
        runs[m] = rows
    # Prove that the public numeric CSV alone regenerates the two source files.
    replay = from_csv(to_csv(runs))
    require(all(serialized(replay[m]) == serialized(runs[m]) for m in METHODS))
    return replay


def _window(left: list[Row], right: list[Row], first: int, last: int) -> dict:
    pairs = list(zip(left[first - 1 : last], right[first - 1 : last], strict=True))
    a, b = (median(t[i]["pssKiB"] for t in pairs) for i in (0, 1))
    return {
        "from": first,
        "through": last,
        "buffer_kib": a,
        "inline_kib": b,
        "difference_kib": a - b,
        "paired_median_kib": median(x["pssKiB"] - y["pssKiB"] for x, y in pairs),
    }


def _timing(left: list[Row], right: list[Row]) -> dict:
    delta = [a["ms"] - b["ms"] for a, b in zip(left, right, strict=True)]
    return {
        "readings": len(delta),
        "negative": sum(v < 0 for v in delta),
        "equal": delta.count(0),
        "positive": sum(v > 0 for v in delta),
        "median_ms": median(delta),
        "max_absolute_ms": max(map(abs, delta)),
    }


def report(runs: Runs) -> dict:
    # Require a fully replayable trace even when called without the CLI.
    to_csv(runs)

    def phase(kind):
        return tuple([r for r in runs[m] if r["phase"] == kind] for m in METHODS)

    left, right = phase("idle")
    windows = {name: _window(left, right, x, y) for name, (x, y) in WINDOWS.items()}
    first = windows["after_warmup"]
    growth = {
        name: {k: r[k] - first[k] for k in first if k.endswith("_kib")}
        for name, r in windows.items()
        if name != "after_warmup"
    }
    stats = {}
    for m in METHODS:
        rows = runs[m]
        checkpoints = [r["pickers"] for r in rows[:-1] if "pickers" in r]
        deviations = [
            {
                "cycle": r["cycle"],
                "ticks": r["ticks"] - r0["ticks"],
                "extra": r["ticks"] - r0["ticks"] - 30,
            }
            for r, r0 in zip(
                [r for r in rows if r["phase"] == "idle"],
                [r for r in rows if r["phase"] == "playing"],
                strict=True,
            )
            if r["ticks"] - r0["ticks"] != 30
        ]
        stats[m] = {
            "sha256": hashlib.sha256(serialized(rows)).hexdigest(),
            "elapsed_ms": rows[-2]["ms"],
            "shutdown_ms": rows[-1]["ms"],
            "ticks": rows[-1]["ticks"],
            "playback_exceptions": deviations,
            "cycles": rows[-1]["cycle"],
            "restarts": rows[-1]["restarts"],
            "reviews": len(checkpoints),
            "max_pss_kib": max(r["pssKiB"] for r in rows[:-1]),
            "first_idle_check": checkpoints[0],
            "last_idle_check": checkpoints[-1],
            "after_collection": rows[-1]["pickers"],
            "all_present_readings": sum(r["present"] == r["observed"] for r in checkpoints),
            "none_present_readings": sum(r["present"] == 0 for r in checkpoints),
        }
    return {
        "runs": stats,
        "windows": windows,
        "growth": growth,
        "blocks": [_window(left, right, i, i + 59) for i in range(1, 481, 60)],
        "elapsed_offset": {
            name: _timing(*phase(name)) for name in ("playing", "multiple", "review", "idle")
        },
    }


def render(runs: Runs) -> str:
    data = report(runs)
    # Embed checked numbers only. A missing observation stays missing.
    data["idle"] = {
        m: [
            [
                r["ms"],
                r["pssKiB"],
                *[r["pickers"][k] for k in ("present", "nodes", "listeners", "heapKiB")],
            ]
            if "pickers" in r
            else [r["ms"], r["pssKiB"]]
            for r in runs[m]
            if r["phase"] == "idle"
        ]
        for m in METHODS
    }
    return with_data(Path(__file__).with_name("paired-soak.html"), "__PAIR__", data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "input", type=Path, help="directory with both JSONL logs or a verified paired.csv"
    )
    parser.add_argument("output", type=Path, help="new empty output path")
    args = parser.parse_args()
    if args.input.is_dir():
        runs = load(args.input)
    else:
        require(
            not args.input.is_symlink()
            and args.input.is_file()
            and args.input.stat().st_size <= 500_000
        )
        runs = from_csv(args.input.read_bytes())
    data = to_csv(runs)
    summary = json.dumps(report(runs), indent=2, ensure_ascii=False) + "\n"
    page = render(runs)
    args.output.mkdir()
    (args.output / "paired.csv").write_bytes(data)
    (args.output / "paired.json").write_bytes(summary.encode())
    (args.output / "paired.html").write_bytes(page.encode())
    for m in METHODS:
        (args.output / (m + ".jsonl")).write_bytes(serialized(runs[m]))
    print(summary, end="")


if __name__ == "__main__":
    main()
