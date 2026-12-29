"""Check actual telemetry before reporting a desktop run or soak as complete."""

import argparse
import json
import math
from collections import Counter
from pathlib import Path
from statistics import median

from .http_mix import Record, summarize

DURATION_MS = 8 * 60 * 60 * 1000
MINIMUM = {
    "first_launch": 1,
    "launch": 20,
    "switch": 100,
    "search": 100,
    "load": 100,
    "drag": 100,
    "release": 1,
    "load_mount": 1,
    "restart_to_tick": 20,
}


def desktop(rows: list[Record]) -> Record:
    times, animations, counts = [], {}, Counter()
    for row in rows:
        name = row["name"]
        if name == "animation":
            gaps = row["intervals_ms"]
            if not gaps or any(not math.isfinite(g) or g <= 0 for g in gaps):
                raise ValueError("invalid frame intervals")
            frames = [{"name": "frames", "ms": ms, "status": "ok"} for ms in gaps]
            animations[row["kind"]] = {
                **summarize(frames)["frames"],
                "over_25ms": sum(gap > 25 for gap in gaps),
                "over_50ms": sum(gap > 50 for gap in gaps),
            }
        if "status" not in row:
            continue
        if row["status"] == "ok":
            counts[name] += 1
        dual = name in ("switch", "search", "drag", "release", "load")
        for measurement in ("ready_ms", "next_ms") if dual else ("ms",):
            value = row.get(measurement)
            if row["status"] == "ok" and (not math.isfinite(value) or value < 0):
                raise ValueError("invalid time")
            times.append(
                {
                    "name": f"{name}.{measurement}" if dual else name,
                    "ms": value,
                    "status": row["status"],
                }
            )
    missing = [key for key, n in MINIMUM.items() if counts[key] < n]
    return {
        "summary": summarize(times),
        "animations": animations,
        "insufficient_samples": missing,
        "completed": bool(rows)
        and rows[-1]["name"] == "end"
        and not missing
        and all(row["status"] == "ok" for row in times),
    }


def stream(rows: list[Record]) -> Record:
    """Keep failures and short runs distinct from a complete stream and restart test."""
    times: list[Record] = []
    calls = 0
    previous = 18128  # 14:32:08 on the immutable demo tape
    counts = Counter()
    for row in rows:
        name = row["name"]
        if name == "end":
            continue
        if name not in ("start", "stream", "service_recovery"):
            raise ValueError("unknown sample type")
        fields = (
            ["work_ms", "ipc_ms", "render_ms", "ready_ms", "next_ms"]
            if name == "stream"
            else ["restart_ms", "ipc_ms", "ready_ms", "next_ms", "total_ms"]
        )
        if row["status"] == "ok":
            if name == "start" or any(not math.isfinite(row[k]) or row[k] < 0 for k in fields):
                raise ValueError("invalid time")
            extra = row.get("extra", 0)
            if (
                type(extra) is not int
                or extra < 0
                or row["sequence"] != previous + extra + 1
                or row["ready_ms"] > row["next_ms"]
            ):
                raise ValueError("invalid sequence or timing")
            previous = row["sequence"]
            if name == "stream":
                if (
                    extra
                    or counts["service_recovery"]
                    or (row["work_ms"] + row["ipc_ms"] + row["render_ms"] != row["ready_ms"])
                ):
                    raise ValueError("invalid tick")
                if row["detail_headers_ms"] is not None:
                    if not 0 <= row["detail_headers_ms"] <= row["render_ms"]:
                        raise ValueError("invalid detail timing")
                    calls += 1
            elif (
                row["restart_ms"] + row["next_ms"] != row["total_ms"]
                or row["ready_ms"] < row["ipc_ms"]
            ):
                raise ValueError("invalid restart timing")
            counts[name] += 1
        times.extend(
            {"name": f"{name}.{k}", "ms": row.get(k), "status": row["status"]} for k in fields
        )
    return {
        "summary": summarize(times),
        "full_detail_requests": calls,
        "completed": bool(rows)
        and rows[-1]["name"] == "end"
        and rows[-1]["samples"] == counts["stream"] >= 100
        and rows[-1]["restarts"] == counts["service_recovery"] >= 20
        and len(rows) == sum(counts.values()) + 1
        and all(row["status"] == "ok" for row in rows),
    }


BARS = {"1d": 213, "5d": 1165, "day": 483, "week": 104, "month": 24}


def history(rows: list[Record]) -> Record:
    """Require one first/repeat pair for each period in each new process."""
    closed = bool(rows and rows[-1]["name"] == "end")
    result = rows[:-1] if closed else rows
    samples = rows[-1]["samples"] if closed else 0
    paired = 1 <= samples <= 1000 and len(result) == samples * len(BARS) * 2
    periods = list(BARS)
    for k, row in enumerate(result):
        if row["status"] != "ok":
            paired = False
            continue
        run, pos = divmod(k, 2 * len(BARS))
        index, repeat = divmod(pos, 2)
        period = periods[(run + index) % len(BARS)]
        if not math.isfinite(row["ms"]) or row["ms"] < 0:
            raise ValueError("invalid round trip")
        paired = paired and (
            row["run"] == run + 1
            and row["index"] == index
            and row["name"] == ("repeat." if repeat else "first.") + period
            and row["n"] == BARS[period]
        )
    return {
        "completed": closed and samples >= 100 and paired,
        "paired": closed and paired,
        "samples": samples,
        "summary": summarize(result),
    }


def counters(rows: list[Record]) -> Record:
    if not rows:
        return {}
    summary = {}
    for key in ("pssKiB", "threads", "descriptors", "processes"):
        values = [r[key] for r in rows]
        summary[key] = {"min": min(values), "median": median(values), "max": max(values)}
    return summary


def soak(rows: list[Record]) -> Record:
    if not rows or rows[0]["phase"] != "start":
        raise ValueError("missing start")
    if any(b["ms"] < a["ms"] for a, b in zip(rows, rows[1:], strict=False)):
        raise ValueError("time moved backwards")
    readings = [row for row in rows if row["phase"] != "closed"]
    idle = [r for r in readings if r["phase"] == "idle"]
    end = readings[-1]
    expected = ["start"]
    for cycle in range(1, len(idle) + 1):
        expected.append("playing")
        if (cycle - 1) % 5 == 0:
            expected.append("multiple")
        expected.append("idle")
    expected.extend(("end", "closed"))
    valid = all(
        r["subscriptions"] == int(r["phase"] == "playing")
        and r["windows"] == 1 + int(r["phase"] == "multiple")
        and r["workerBusy"] is False
        and r["processes"] >= 3
        and all(r[key] > 0 for key in ("threads", "descriptors", "pssKiB"))
        for r in readings
    )
    sequence_ok = all(
        r["cycle"] == i
        and r["restarts"] == math.ceil(i / 20)
        and r["secondary"] == math.ceil(i / 5)
        and r["ticks"] >= i * 2
        for i, r in enumerate(idle, 1)
    )
    complete = (
        bool(idle)
        and end["ms"] >= DURATION_MS
        and all(
            0 < b["ms"] - a["ms"] <= 360_000
            for a, b in zip([rows[0], *idle[:-1]], idle, strict=False)
        )
        and end["ms"] - idle[-1]["ms"] < 10000
        and valid
        and sequence_ok
        and [r["phase"] for r in rows] == expected
        and all(
            end[k] == rows[-1][k] == idle[-1][k]
            for k in ("cycle", "restarts", "secondary", "ticks")
        )
    )
    return {
        "completed_8h": complete,
        "elapsed_ms": end["ms"],
        "cycles": len(idle),
        "restarts": end["restarts"],
        "secondary": end["secondary"],
        "ticks": end["ticks"],
        "observations": len(readings),
        "counters_ok": valid,
        "sequence_ok": sequence_ok,
        "single": counters([row for row in readings if row["windows"] == 1]),
        "multiple": counters([row for row in readings if row["windows"] == 2]),
        "idle_after_warmup": counters(idle[5:35]),
        "idle_last_30": counters(idle[-30:]),
        "idle_per_60_cycles": [counters(idle[i : i + 60]) for i in range(0, len(idle), 60)],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = {"desktop": desktop, "soak": soak, "stream": stream, "history": history}
    parser.add_argument("kind", choices=commands)
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.path.read_text().splitlines() if line.strip()]
    report = commands[args.kind](rows)
    print(json.dumps(report, indent=2, allow_nan=False))
    if not report.get("completed", report.get("completed_8h")):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
