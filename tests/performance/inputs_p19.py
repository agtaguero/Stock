"""Reconcile full native/inline P1.8/P1.9 trials. Only whitelisted counters are exportable."""

import argparse
import gzip
import hashlib
import json
from collections.abc import Iterator
from pathlib import Path
from statistics import median

from .endurance_report import FLAGS
from .paired_soak import CLOCK, DETAILS, PICKERS, SYSTEM, WINDOWS

TRIALS = {
    f"p1{minor}-{picker}": (f"1.0.0-alpha.1.p1.{minor}", picker)
    for minor in (8, 9)
    for picker in ("native", "inline")
}
DURATION = 28_800
CADENCE = 60
CYCLES = DURATION // CADENCE
MAX_BYTES = 4_194_304
EXTRA = {
    "start": {*FLAGS, "picker", "version", "reviewEvery", "duration", "cadence"},
    "playing": {"began", "switches"},
    "multiple": set(),
    "review": {*DETAILS, "queries"},
    "idle": {"updates"},
    "end": set(),
    "closed": {"pickers"},
}


def require(ok: bool, text: str = "Unverified input observation") -> None:
    if not ok:
        raise ValueError(text)


def unique(pairs: list[tuple[str, object]]) -> dict:
    row = dict(pairs)
    require(len(row) == len(pairs), "Duplicate field")
    return row


def verify_summary(expected: object, computed: object) -> None:
    # Numeric equality in Python would silently accept true in place of 1.
    require(
        json.dumps(expected, sort_keys=True, allow_nan=False)
        == json.dumps(computed, sort_keys=True, allow_nan=False),
        "Summary or trace mismatch",
    )


def number(value, minimum: int = 0) -> int:
    require(type(value) is int and minimum <= value < 2**53, "Invalid counter")
    return value


def read(path: Path) -> list[dict]:
    reader = gzip.open if path.suffix == ".gz" else open
    with reader(path, "rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    require(0 < len(data) <= MAX_BYTES and data.endswith(b"\n"), "Incomplete trace")
    return [json.loads(line, object_pairs_hook=unique) for line in data.splitlines()]


def phases() -> Iterator[tuple[int, str]]:
    yield 0, "start"
    for c in range(1, CYCLES + 1):
        yield c, "playing"
        if (c - 1) % 5 == 0:
            yield c, "multiple"
        if (c - 1) % 4 == 0:
            yield c, "review"
        yield c, "idle"
    yield CYCLES, "end"
    yield CYCLES, "closed"


def validate(rows: list[dict], version: str, picker: str) -> None:
    """Reject partial, reordered or edited readings before display or archiving."""
    require((version, picker) in TRIALS.values())
    _validate_sequence(rows, version, picker)


def _validate_sequence(rows: list[dict], version: str, picker: str) -> None:
    ms = ticks = start = last_observed = in_round = 0
    for row, (cycle, phase) in zip(rows, phases(), strict=True):
        review = (cycle - 1) % 4 == 0
        fields = {"phase", *CLOCK} | EXTRA[phase]
        if phase != "closed":
            fields.update((*SYSTEM, "workerBusy"))
        if phase == "idle" and review:
            fields.add("pickers")
        if phase == "review" and picker == "native":
            fields.add("confirmations")
        require(type(row) is dict and row.keys() == fields, "Unexpected fields")
        require(row["phase"] == phase and row["cycle"] == cycle, "Unexpected phase")
        for key in CLOCK:
            number(row[key])
        require(row["ms"] >= ms, "Clock moved back")
        previous, ms = ms, row["ms"]
        done = cycle - int(phase == "playing")
        require(row["restarts"] == (done + 19) // 20, "Restart count")
        require(row["secondary"] == (done + 4) // 5, "Secondary window count")
        if phase != "closed":
            for key in SYSTEM:
                number(row[key])
            require(row["windows"] == 1 + int(phase == "multiple"))
            require(row["workerBusy"] is False and row["subscriptions"] == int(phase == "playing"))
            require(
                row["processes"] >= 3
                and min(row[k] for k in ("pssKiB", "threads", "descriptors")) > 0
            )
        if phase == "start":
            require(all(row[k] is True for k in FLAGS))
            require(row["version"] == version and row["picker"] == picker, "Wrong group")
            require(number(row["reviewEvery"]) == 4)
            require(number(row["duration"]) == DURATION and number(row["cadence"]) == CADENCE)
        if phase == "playing":
            require(previous <= number(row["began"]) <= ms)
            if cycle == 1:
                start = row["began"]
            require(row["ticks"] == ticks)
            in_round = 0
        if phase in ("playing", "review"):
            pair = row["switches" if phase == "playing" else "queries"]
            require(type(pair) is list and len(pair) == 2)
            for value in pair:
                number(value, 1)
        if phase == "review":
            require(all(number(row[k]) == expected for k, expected in DETAILS.items()))
            if picker == "native":
                clicks = row["confirmations"]
                require(type(clicks) is list and len(clicks) == 6)
                require(all(number(v, 1) <= 2 for v in clicks))
        if phase == "idle":
            require(ms + 5 >= start + cycle * 1000 * CADENCE, "Shortened cycle")
            # The renderer has a separate time origin. Only compare deltas on
            # that clock; never subtract its timestamps from runner clocks.
            readings = row["updates"]
            require(type(readings) is list and 1 <= len(readings) <= 51)
            second = 8
            for reading in readings:
                require(type(reading) is list and len(reading) == 2)
                number(reading[0], second + 1)
                number(reading[1], last_observed + 1)
                second, last_observed = reading
            require(not in_round or row["ticks"] == in_round)
            advance = row["ticks"] - ticks
            require(30 <= advance <= 51 and second <= advance + 8, "Clock and ticks differ")
            ticks = row["ticks"]
        elif phase in ("start", "end", "closed"):
            require(row["ticks"] == ticks)
            if phase != "start":
                require(ms + 5 >= start + DURATION * 1000, "Less than eight hours")
        elif phase in ("review", "multiple"):
            require(ticks + 30 <= row["ticks"] <= ticks + 51)
            require(not in_round or row["ticks"] == in_round)
            in_round = row["ticks"]
        if "pickers" in row:
            counts = row["pickers"]
            require(type(counts) is dict and counts.keys() == set(PICKERS))
            for value in counts.values():
                number(value)
            require(counts["observed"] == (cycle + 3) // 4)
            require(not (counts["held"] or counts["attached"] or counts["dialogs"]))
            require(counts["present"] <= counts["observed"] and counts["heapKiB"] > 0)


def stats(values: list[int]) -> dict:
    ordered = sorted(values)
    size = len(ordered)
    if not size:
        return {"count": 0}
    return {
        "count": size,
        "median": median(ordered),
        "p95": ordered[(size * 95 - 1) // 100],
        "p99": ordered[(size * 99 - 1) // 100],
        "max": ordered[-1],
    }


def _intervals(rows: list[dict], restart: bool) -> dict:
    gaps = []
    positions = []
    missing = []
    total = 0
    previous = 0
    for row in rows:
        observed = row["updates"]
        cycle = row["cycle"]
        ticks = row["ticks"] - previous
        previous = row["ticks"]
        if ((cycle - 1) % 20 == 0) != restart:
            continue
        total += ticks
        seen = {s for s, _ in observed}
        missing.extend([cycle, s] for s in range(9, 9 + ticks) if s not in seen)
        for (a, begin), (b, end) in zip(observed[:-1], observed[1:], strict=True):
            interval = end - begin
            gaps.append(interval)
            if interval > 1_250_000:
                positions.append([cycle, a, b, interval])
    return {
        **stats(gaps),
        "ticks": total,
        "missed": missing,
        "over1250ms": len(positions),
        "over1500ms": sum(n > 1_500_000 for n in gaps),
        "long": positions,
    }


def summary(rows: list[dict], group: str) -> dict:
    return metrics_for(rows, *TRIALS[group])


def metrics_for(rows: list[dict], version: str, picker: str) -> dict:
    """Validate the fixed schedule, matching the build and method supplied by each study."""
    _validate_sequence(rows, version, picker)
    idle = [r for r in rows if r["phase"] == "idle"]
    reviews = [r for r in rows if r["phase"] == "review"]
    plays = [r for r in rows if r["phase"] == "playing"]
    pickers = [r["pickers"] for r in idle if "pickers" in r]
    resource = {}
    for key in ("pssKiB", "threads", "descriptors", "processes"):
        samples = [r[key] for r in idle]
        windows = {n: median(samples[a - 1 : b]) for n, (a, b) in WINDOWS.items()}
        resource[key] = {
            **windows,
            "delta": windows["last_30"] - windows["after_warmup"],
            "earlier_delta": windows["earlier_30"] - windows["after_warmup"],
            "hourly": [median(samples[i : i + 60]) for i in range(0, CYCLES, 60)],
            "peak_idle": max(samples),
            "peak_all": max(r[key] for r in rows[:-1]),
        }
    switches = [t for r in plays for t in r["switches"]]
    origin = plays[0]["began"]
    late_ms = [r["began"] - origin - i * CADENCE * 1000 for i, r in enumerate(plays)]
    return {
        "version": rows[0]["version"],
        "picker": rows[0]["picker"],
        "cycles": len(idle),
        "ms": rows[-2]["ms"] - origin,
        "restarts": rows[-1]["restarts"],
        "secondary": rows[-1]["secondary"],
        "ticks": rows[-1]["ticks"],
        "reviews": len(reviews),
        "second_open": [
            [r["cycle"], slot]
            for r in reviews
            for slot, clicks in enumerate(r.get("confirmations", []), 1)
            if clicks == 2
        ],
        "start_lag_ms": stats(late_ms),
        "resources": resource,
        "nodes_before_gc": stats([x["present"] for x in pickers]),
        "post_gc": rows[-1]["pickers"],
        "switch_us": {**stats(switches), "over150ms": sum(t > 150_000 for t in switches)},
        "first_us": stats([r["queries"][0] for r in reviews]),
        "last_us": stats([r["queries"][1] for r in reviews]),
        "normal_intervals_us": _intervals(idle, False),
        "restart_intervals_us": _intervals(idle, True),
    }


def serialize(rows: list[dict]) -> bytes:
    return b"".join(
        (json.dumps(row, separators=(",", ":"), allow_nan=False) + "\n").encode("ascii")
        for row in rows
    )


def report(directory: Path, output: Path | None = None) -> dict:
    """A fresh directory is required for an export. Replay reads only the four named traces."""
    checks, exported = {}, {}
    for key in TRIALS:
        source = directory / (key + (".jsonl" if output else ".jsonl.gz"))
        rows = read(source)
        metrics = summary(rows, key)
        raw = serialize(rows)
        checks[key] = {"sha256_jsonl": hashlib.sha256(raw).hexdigest(), **metrics}
        if output:
            exported[key] = gzip.compress(raw, mtime=0)
    if output:
        output.mkdir(parents=True, exist_ok=False)
        for key, content in exported.items():
            (output / (key + ".jsonl.gz")).write_bytes(content)
        (output / "summary.json").write_text(json.dumps(checks, indent=2) + "\n")
    else:
        expected = json.loads((directory / "summary.json").read_text(), object_pairs_hook=unique)
        verify_summary(expected, checks)
    return checks


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--export", type=Path)
    args = parser.parse_args()
    for name, record in report(args.directory, args.export).items():
        print(name, record["cycles"], record["sha256_jsonl"])
