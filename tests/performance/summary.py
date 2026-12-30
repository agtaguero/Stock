"""Check actual telemetry before reporting a desktop run or soak as complete."""

import argparse
import json
import math
from collections import Counter
from itertools import accumulate
from pathlib import Path
from statistics import median

from .http_mix import Record, summarize
from .picker_probe import soak_observations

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


def measurement_summary(path: Path, version: str) -> Path:
    """Newer packages keep separate edition prefixes on endurance summaries only."""
    prefix = {"P1.6": "p16-", "P1.7": "p17-"}.get(version, "")
    if path.parent.name == "endurance" and path.stem in {"soak", "bridge", "display"}:
        return path.with_name(prefix + path.stem + ".json")
    return path.with_suffix(".json")


def scheduler(rows: list[Record]) -> Record | None:
    """Conservative overlap with the driver window, including its own overhead."""
    timers = [r for r in rows if r["name"] == "scheduler"]
    if not timers:  # Preserve pre-sampler reports.
        return None
    if len(timers) != 1:
        raise ValueError("expected one independent timer")
    timer = timers[0]
    intervals = timer["intervals_ms"]
    threshold = timer["threshold_ms"]
    if not (
        timer["count"] >= timer["delayed"] >= len(intervals)
        and timer["truncated"] == (timer["delayed"] > len(intervals))
        and timer["max_ms"] > 0
        and threshold > timer["period_ms"] > 0
    ):
        raise ValueError("invalid independent timer samples")
    previous = 0
    for start, stop in intervals:
        # Timestamp pairs have been rounded independently to hundredths of a ms.
        if not (
            previous <= start < stop and threshold - 0.02 <= stop - start <= timer["max_ms"] + 0.02
        ):
            raise ValueError("invalid independent timer interval")
        previous = stop
    observed = {}
    for kind in ("switch", "drag", "release", "load", "search"):
        events = [r for r in rows if r["name"] == kind and r["status"] == "ok"]
        overlaps = []
        for event in events:
            if not (0 <= event["from_ms"] <= event["until_ms"]):
                raise ValueError("invalid driver interval")
            if any(a < event["until_ms"] and b > event["from_ms"] for a, b in intervals):
                overlaps.append(event["next_ms"])
        observed[kind] = {
            "samples": len(events),
            "overlaps": len(overlaps),
            "max_next_ms_during_overlap": max(overlaps, default=None),
        }
    return {
        **{k: v for k, v in timer.items() if k not in ("intervals_ms", "name")},
        "events": observed,
    }


def _valid_ms(value: object) -> bool:
    return (type(value) is int and value >= 0) or (
        type(value) is float and math.isfinite(value) and value >= 0
    )


def desktop(rows: list[Record]) -> Record:
    times, animations, counts = [], {}, Counter()
    launches = [r for r in rows if r["name"] in ("first_launch", "launch")]
    timed = any("pre_search_ms" in r or "visible_ms" in r for r in launches) or bool(
        rows and rows[-1].get("timed_launch")
    )
    for row in rows:
        name = row["name"]
        if name == "animation":
            gaps = row["intervals_ms"]
            if not gaps or any(not math.isfinite(g) or g <= 0 for g in gaps):
                raise ValueError("invalid frame intervals")
            frames = [{"name": "frames", "ms": ms, "status": "ok"} for ms in gaps]
            animations[row["kind"]] = {
                **summarize(frames)["frames"],
                "iterations": row.get("iterations"),
                "over_25ms": sum(gap > 25 for gap in gaps),
                "over_50ms": sum(gap > 50 for gap in gaps),
            }
        if "status" not in row:
            continue
        if row["status"] == "ok":
            counts[name] += 1
            if timed and name in ("first_launch", "launch"):
                before = row.get("pre_search_ms", -1)
                visible = row.get("visible_ms", -1)
                if not (0 <= visible <= before <= row["ms"]):
                    raise ValueError("invalid desktop launch clocks")
                times.extend(
                    dict(name=f"{name}.{key}", ms=row[key], status="ok")
                    for key in ("pre_search_ms", "visible_ms")
                )
        dual = name in ("switch", "search", "drag", "release", "load")
        for measurement in ("ready_ms", "next_ms") if dual else ("ms",):
            value = row.get(measurement)
            if row["status"] == "ok" and not _valid_ms(value):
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
        "launch_over_5s": sum(
            r["name"] == "launch" and r["status"] == "ok" and r["ms"] > 5000 for r in launches
        ),
        "independent_timer": scheduler(rows),
        "insufficient_samples": missing,
        "completed": bool(rows)
        and rows[-1]["name"] == "end"
        and not missing
        and all(row["status"] == "ok" for row in times),
    }


BOOT_STAGES = (
    "entry",
    "uvicorn",
    "fastapi",
    "contracts",
    "storage",
    "api",
    "snapshot",
    "routes",
    "new_store",
)


def startup(rows: list[Record]) -> Record:
    """The sum is computed per process before taking any percentiles."""
    closed = bool(rows and rows[-1]["name"] == "end")
    samples = rows[:-1] if closed else rows
    metrics = []
    for number, row in enumerate(samples, 1):
        if row["name"] != "startup" or row["number"] != number or tuple(row["data"]) != BOOT_STAGES:
            raise ValueError("incomplete or reordered startup")
        for metric in ("wall_ms", "process_ms"):
            stages = {k: stage[metric] for k, stage in row["data"].items()}
            if not all(math.isfinite(v) and v >= 0 for v in stages.values()):
                raise ValueError("invalid startup counter")
            stages["total"] = sum(stages.values())
            metrics.extend(
                dict(name=key + "." + metric, ms=value, status="ok")
                for key, value in stages.items()
            )
    return {
        "completed": closed and len(samples) == rows[-1]["samples"] and len(samples) >= 20,
        "summary": summarize(metrics),
    }


def scale(rows: list[Record]) -> Record:
    """Keep the two transition styles and the idle control on separate clocks."""
    modes = ("regular", "reduced", "static")
    closed = bool(rows and rows[-1]["name"] == "end")
    samples = rows[:-1] if closed else rows
    for i, row in enumerate(samples):
        block, offset = divmod(i, 3)
        if (
            row["name"] != "scale"
            or row["round"] != block
            or row["mode"] != modes[(block + offset) % 3]
        ):
            raise ValueError("missing or reordered control")
        gaps = row["intervals_ms"]
        elapsed = row["elapsed_ms"]
        if (
            not gaps
            or any(not math.isfinite(g) or g <= 0 for g in gaps)
            or not math.isclose(sum(gaps), elapsed, abs_tol=0.01 * len(gaps))
            or not all(
                math.isfinite(row[k]) and row[k] >= 0 for k in ("renderer_main_ms", "queued_ms")
            )
        ):
            raise ValueError("invalid frame or renderer counters")
        for key, n in (("tasks_ms", 2), ("slow_ms", 6)):
            for event in row[key]:
                if (
                    len(event) != n
                    or not all(math.isfinite(t) and t >= 0 for t in event)
                    or event[0] > elapsed
                    or event[1] <= 0
                ):
                    raise ValueError("invalid observer timing")
    result = {}
    for mode in modes:
        group = [r for r in samples if r["mode"] == mode]
        if not group:
            continue
        intervals = [x for r in group for x in r["intervals_ms"]]
        tasks = [e[1] for r in group for e in r["tasks_ms"]]
        slow = [e for r in group for e in r["slow_ms"]]
        stats = summarize([dict(name="frames", ms=v, status="ok") for v in intervals])
        result[mode] = {
            "blocks": len(group),
            "elapsed_ms": sum(r["elapsed_ms"] for r in group),
            "renderer_main_ms": sum(r["renderer_main_ms"] for r in group),
            "queued_ms": sum(r["queued_ms"] for r in group),
            "frames": stats["frames"],
            "over_25ms": sum(g > 25 for g in intervals),
            "over_50ms": sum(g > 50 for g in intervals),
            "long_tasks": len(tasks),
            "max_task_ms": max(tasks, default=None),
            "long_animation_frames": len(slow),
            "longest_animation_frame": max(slow, key=lambda e: e[1], default=None),
        }
    return {
        "completed": closed
        and rows[-1]["iterations"] == 10
        and len(samples) == 3 * rows[-1]["rounds"]
        and len(samples) >= 30,
        "modes": result,
    }


def stream(rows: list[Record]) -> Record:
    """Keep failures and short runs distinct from a complete stream and restart test."""
    times: list[Record] = []
    calls = 0
    sampled_work = 0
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
                # Older probes do not expose the thread CPU clock. A report may
                # use either format but must not silently omit selected ticks.
                if "thread_ms" in row or "wall_ms" in row:
                    for key in ("thread_ms", "wall_ms"):
                        v = row.get(key)
                        if not _valid_ms(v):
                            raise ValueError("invalid worker timing")
                    fields.extend(["thread_ms", "wall_ms"])
                    sampled_work += 1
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
        "worker_timing_samples": sampled_work,
        "completed": bool(rows)
        and rows[-1]["name"] == "end"
        and rows[-1]["samples"] == counts["stream"] >= 100
        and rows[-1]["restarts"] == counts["service_recovery"] >= 20
        and sampled_work in (0, counts["stream"])
        and len(rows) == sum(counts.values()) + 1
        and all(row["status"] == "ok" for row in rows),
    }


BARS = {"1d": 213, "5d": 1165, "day": 483, "week": 104, "month": 24}


def history(rows: list[Record]) -> Record:
    """Require one first/repeat pair for each period in each new process."""
    closed = bool(rows and rows[-1]["name"] == "end")
    result = rows[:-1] if closed else rows
    samples = rows[-1]["samples"] if closed else 0
    queries = [r for r in result if r["name"] != "launch"]
    launches = [r for r in result if r["name"] == "launch"]
    paired = 1 <= samples <= 1000 and len(queries) == samples * len(BARS) * 2
    timing = []
    if launches or (closed and rows[-1].get("timed_launch")):
        paired = paired and len(launches) == samples
        for i, row in enumerate(launches):
            if row["status"] != "ok":
                paired = False
                continue
            total, visible = row["ms"], row["visible_ms"]
            if not (math.isfinite(total) and 0 <= visible <= total):
                raise ValueError("invalid launch clocks")
            paired = paired and (row["run"] == i + 1 and result[i * (2 * len(BARS) + 1)] is row)
            timing.append(dict(name="visible", status="ok", ms=visible))
    periods = list(BARS)
    for k, row in enumerate(queries):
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
        "launch_over_5s": sum(r["status"] == "ok" and r["ms"] > 5000 for r in launches),
        "visible_over_5s": sum(r["ms"] > 5000 for r in timing),
        "summary": summarize(result + timing),
    }


def counters(rows: list[Record]) -> Record:
    if not rows:
        return {}
    summary = {}
    for key in ("pssKiB", "threads", "descriptors", "processes"):
        values = [r[key] for r in rows]
        summary[key] = {"min": min(values), "median": median(values), "max": max(values)}
    return summary


def research_overlap(rows: list[Record]) -> Record | None:
    """A sampled switch must stay in the same live plan and the requested worker state."""
    switches = [row for row in rows if row["name"] == "switch"]
    if not rows or rows[-1]["name"] != "end":
        return None
    totals = rows[-1].get("research")
    fields = ("planBefore", "planAfter", "sameWorkerState")
    if totals is None and not any(k in row for row in switches for k in fields):
        return None
    if not isinstance(totals, dict):
        raise ValueError("missing research totals")
    plans = totals.get("plans")
    if (
        type(plans) is not int
        or not 1 <= plans <= len(switches)
        or totals.get("settled") != 2 * plans
        or totals.get("reports") != 2 * plans
        or totals.get("expenseFen") != 0
    ):
        raise ValueError("incomplete research plan or unexpected expense")
    last = 0
    plan_finished = False
    boundaries = Counter()
    for row in switches:
        before = row.get("planBefore")
        after = row.get("planAfter")
        worker = row.get("sameWorkerState")
        if (
            type(before) is not int
            or not 1 <= before <= plans
            or not last <= before <= last + 1
            or (plan_finished and before == last)
            or "planAfter" not in row
            or (after is not None and (type(after) is not int or after != before))
            or type(worker) is not bool
            or row["confirmed"] is not (worker and after == before)
        ):
            raise ValueError("invalid concurrent research sample")
        last = before
        plan_finished = after is None
        if plan_finished:
            boundaries["plan_finished"] += 1
        if not worker:
            boundaries["worker_finished"] += 1
    if last != plans:
        raise ValueError("research plans missing from switch samples")
    return {**totals, "boundaries": dict(boundaries)}


def mixed(rows: list[Record]) -> Record:
    """Separate queries spanning a worker boundary from verified paired samples."""
    phases = ("baseline", "backfill", "factor", "stress")
    fields = ("ready_ms", "next_ms", "follow_ms")
    metrics: list[Record] = []
    trials: Counter[str] = Counter()
    confirmed: Counter[str] = Counter()
    jobs: Counter[str] = Counter()
    resources = []
    ticks = []
    replay = []
    for row in rows:
        if row["name"] == "switch":
            key = row["phase"]
            trials[key] += 1
            if (
                key not in phases
                or trials[key] != row["attempt"]
                or row["ready_ms"] > row["next_ms"]
                or not all(math.isfinite(row[k]) and row[k] >= 0 for k in fields)
                or type(row["confirmed"]) is not bool
            ):
                raise ValueError("invalid multi-window sample")
            if row["confirmed"] and row["status"] == "ok":
                confirmed[key] += 1
            label = key if row["confirmed"] else key + ".unconfirmed"
            metrics.extend(
                {"name": label + "." + k, "ms": row[k], "status": row["status"]} for k in fields
            )
        elif row["name"] == "job":
            jobs[row["kind"]] += 1
            metrics.append(dict(row, name="job." + row["kind"]))
        elif row["name"] == "tick":
            if row["sequence"] != len(ticks) + 1 or (
                ticks and (not math.isfinite(row["interval_ms"]) or row["interval_ms"] <= 0)
            ):
                raise ValueError("invalid or missing synthetic tick")
            if ticks:
                metrics.append(dict(name="tick.spacing", ms=row["interval_ms"], status="ok"))
            ticks.append(row)
        elif row["name"] == "resource":
            resources.append(row)
        elif row["name"] == "replay":
            replay.append(row)
        elif row["name"] not in ("failure", "end", "single"):
            raise ValueError("unknown phase")
    total = rows[-1]["samples"] if rows and rows[-1]["name"] == "end" else 0
    complete = (
        total >= 100
        and len(ticks) >= total
        and all(r["ok"] is True for r in ticks)
        and all(confirmed[k] == total for k in phases)
        and all(jobs[k] > 0 for k in phases[1:])
        and all(r.get("status", "ok") == "ok" and r["name"] != "failure" for r in rows)
        and [r["clock"] for r in replay]
        == ["10:32:59", "10:33:00", "10:33:01", "10:33:05", "10:32:59"]
        and any(r["busy"] for r in replay)
        and all(
            any(r["phase"] == k + "-active" and r["busy"] == (k != "baseline") for r in resources)
            for k in phases
        )
        and resources[-1]["phase"] == "recovered"
        and not resources[-1]["busy"]
        and rows[-2]["name"] == "single"
    )
    research = research_overlap(rows)
    return {
        "completed": complete,
        **({"research": research} if research is not None else {}),
        "summary": summarize(metrics),
        "confirmed": dict(confirmed),
        "attempts": dict(trials),
        "jobs": dict(jobs),
        "ticks": len(ticks),
        "replay_during_backfill": sum(r["busy"] for r in replay),
        "three_windows": counters(resources),
        "after_close": counters([r for r in rows if r["name"] == "single"]),
    }


def soak(rows: list[Record]) -> Record:
    if not rows or rows[0]["phase"] != "start":
        raise ValueError("missing start")
    if any(b["ms"] < a["ms"] for a, b in zip(rows, rows[1:], strict=False)):
        raise ValueError("time moved backwards")
    readings = [row for row in rows if row["phase"] != "closed"]
    idle = [r for r in readings if r["phase"] == "idle"]
    end = readings[-1]
    reviews = [r for r in readings if r["phase"] == "review"]
    with_files = rows[0].get("reviewFiles", False)
    disclosures = rows[0].get("disclosures", False)
    references = rows[0].get("references", False)
    if type(references) is not bool or (references and not disclosures):
        raise ValueError("invalid reference flag")
    if type(disclosures) is not bool or (disclosures and not with_files):
        raise ValueError("invalid disclosure flag")
    if type(with_files) is not bool:
        raise ValueError("invalid review flag")
    expected = ["start"]
    for cycle in range(1, len(idle) + 1):
        expected.append("playing")
        if (cycle - 1) % 5 == 0:
            expected.append("multiple")
            if with_files:
                expected.append("review")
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
    details_ok = all(
        (
            type(r.get("statementRows")) is int
            and r["statementRows"] == 4000
            and type(r.get("comparedFields")) is int
            and r["comparedFields"] == 5
        )
        if disclosures and r["phase"] == "review"
        else "statementRows" not in r and "comparedFields" not in r
        for r in rows
    )
    reference_counts = {
        "referenceRows": 20000,
        "discrepancies": 5000,
        "missingReferences": 5000,
        "differenceExamples": 6,
    }
    references_ok = all(
        (
            all(type(r.get(k)) is int and r[k] == v for k, v in reference_counts.items())
            if references and r["phase"] == "review"
            else reference_counts.keys().isdisjoint(r)
        )
        and ("references" not in r or r["phase"] == "start")
        for r in rows
    )
    sequence_ok = (
        details_ok
        and references_ok
        and all(
            r["cycle"] == 1 + 5 * i
            and i * 5 < len(idle)
            and all(r[k] == idle[i * 5][k] for k in ("restarts", "ticks", "secondary"))
            for i, r in enumerate(reviews)
        )
        and all(
            r["cycle"] == i
            and r["restarts"] == math.ceil(i / 20)
            and r["secondary"] == math.ceil(i / 5)
            and r["ticks"] >= i * 2
            for i, r in enumerate(idle, 1)
        )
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
        **soak_observations(rows),
        "review_files": with_files,
        "verified_file_reviews": len(reviews),
        **({"disclosure_comparisons": len(reviews) if details_ok else 0} if disclosures else {}),
        **({"reference_previews": len(reviews) if references_ok else 0} if references else {}),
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


def _peak_drift(intervals: list[float]) -> float:
    """Include every dispatch relative to its phase's first observed dispatch."""
    return max(abs(t - i * 1000) for i, t in enumerate(accumulate(intervals), 1))


def _observe_tree(raw: object, frames_ms: float) -> Record:
    """Check the optional, clocked snapshots separately from phase-end counters."""
    if not isinstance(raw, dict) or set(raw) != {"duration_ms", "samples"}:
        raise ValueError("missing process observation")
    length, points = raw["duration_ms"], raw["samples"]
    if not (
        type(length) is int
        and frames_ms <= length + 2
        and 0 < length <= 600_000
        and isinstance(points, list)
        and len(range(5000, length - 1000, 10_000))
        <= len(points)
        <= len(range(5000, length + 1, 10_000))
    ):
        raise ValueError("incomplete process observation")
    fields = {"ms", "cost_ms", "processes", "threads", "descriptors", "pssKiB"}
    previous = -1
    for i, point in enumerate(points):
        due = 5000 + i * 10_000
        if not (
            isinstance(point, dict)
            and set(point) == fields
            and all(type(v) is int and v >= int(k != "cost_ms") for k, v in point.items())
            and point["processes"] >= 3
            and due <= point["ms"] < due + 10_000
            and previous < point["ms"]
            and point["ms"] + point["cost_ms"] <= length
        ):
            raise ValueError("invalid process observation")
        previous = point["ms"] + point["cost_ms"]
    return {
        "duration_ms": length,
        "count": len(points),
        "peak_pssKiB": max((p["pssKiB"] for p in points), default=None),
        "cost_ms": sum(p["cost_ms"] for p in points),
        "max_lag_ms": max(
            (p["ms"] - (5000 + i * 10_000) for i, p in enumerate(points)), default=None
        ),
    }


def local_load(rows: list[Record]) -> Record:
    """Require contiguous, independently observed preview/probe and display samples."""
    if not rows or rows[0].get("phase") != "setup":
        raise ValueError("missing local setup")
    start = rows[0]
    local, target = start["local"], start["samples"]
    observe = start.get("sampleTree", False)
    if "sampleTree" in start and observe is not True:
        raise ValueError("invalid process sampling flag")
    observations = {}
    if any("sampleTree" in r for r in rows[1:]) or any(
        "observation" in r and (not observe or r.get("kind") != "complete") for r in rows
    ):
        raise ValueError("unexpected process observation")
    # No workload marker in P1.4, which only exercised previews.
    workload = start.get("workload", "preview")
    timing = start.get("timeFrames", False)
    if "timeFrames" in start and (timing is not True or not observe or workload != "disclosures"):
        raise ValueError("renderer timing requires process samples and synthetic disclosures")
    if (
        any(
            "timeFrames" in r or ("timeline" in r and (not timing or r.get("kind") != "complete"))
            for r in rows[1:]
        )
        or "timeline" in start
    ):
        raise ValueError("unexpected renderer samples")
    timed_frames: list[Record] = []
    diagnostics = {}
    if workload not in ("compare", "preview", "income", "disclosures"):
        raise ValueError("unknown file workload")
    statements = workload in ("income", "disclosures")
    if statements:
        for field, value in (("filesPerJob", 2), ("fieldsPerRow", 5), ("editions", 0)):
            if type(start.get(field)) is not int or start[field] != value:
                raise ValueError("invalid statement setup")
    elif any(k in start for k in ("filesPerJob", "fieldsPerRow", "editions")):
        raise ValueError("unexpected statement metadata")
    if (
        type(local) is not bool
        or type(target) is not int
        or not 3 <= target <= 200
        or type(start["bytes"]) is not int
        or type(start["symbols"]) is not int
        or start["symbols"] != (2000 if statements else 5000)
        or type(start["rows"]) is not int
        or start["rows"] != (4000 if statements else 20000)
        or not 0 < start["bytes"] <= 4 * 1024**2
    ):
        raise ValueError("wrong local test load")
    phases = ["quiet", "file", "both", "model"] if local else ["quiet", "file"]
    completed = []
    times: list[Record] = []
    frames = 0
    jobs = Counter()
    covered = Counter()
    cadence = {}
    displayed: list[float] = []
    sent: list[float] = []
    last_next = 0.0

    def metric(key: str, ms: float):
        if not _valid_ms(ms):
            raise ValueError("invalid measurement")
        times.append({"name": key, "status": "ok", "ms": ms})

    expected_end = {"phase": "end", "samples": target, "local": local}
    if "workload" in start:
        expected_end["workload"] = workload
    ended = (
        rows[-1] == expected_end and rows[-1]["local"] is local and type(rows[-1]["samples"]) is int
    )
    for row in rows[1:-1] if ended else rows[1:]:
        phase = row["phase"]
        if len(completed) >= len(phases) or phase != phases[len(completed)]:
            raise ValueError("incorrect phase order")
        active = {"file", "model"} if phase == "both" else {phase} - {"quiet"}
        kind = row["kind"]
        if kind in active and not frames:
            jobs[kind] += 1
            metric(phase + "." + kind, row["ms"])
        elif kind == "frame":
            if timing:
                timed_frames.append(row)
            if type(row["sequence"]) is not int or row["sequence"] != 18129 + frames:
                raise ValueError("missing demo tick")
            if row["ready_ms"] > row["next_ms"]:
                raise ValueError("invalid presentation time")
            if frames:
                metric(phase + ".spacing", row["interval_ms"])
                # next_ms is relative to the main-process send. Difference the
                # two presentation timestamps to recover IPC-to-IPC spacing.
                gap = row["interval_ms"] + last_next - row["next_ms"]
                metric(phase + ".ipc_spacing", gap)
                displayed.append(row["interval_ms"])
                sent.append(gap)
            elif row["interval_ms"] is not None:
                raise ValueError("unexpected first interval")
            metric(phase + ".next", row["next_ms"])
            last_next = row["next_ms"]
            metric(phase + ".ready", row["ready_ms"])
            if any(
                type(row[k]) is not bool or (row[k] and k not in active) for k in ("file", "model")
            ):
                raise ValueError("invalid load overlap")
            if all(row[k] for k in active):
                covered[phase] += 1
                metric(phase + ".overlap", row["next_ms"])
            frames += 1
        elif kind == "complete":
            if statements and (
                type(row.get("editions")) is not int
                or row["editions"] != 0
                or type(row.get("checkedRows")) is not int
                or row["checkedRows"] != jobs["file"] * 4000
            ):
                raise ValueError("incomplete statement verification")
            counters = ("pssKiB", "threads", "descriptors", "processes")
            if (
                any(type(row[k]) is not int for k in (*counters, "files", "probes", "frames"))
                or row["files"] != jobs["file"]
                or row["probes"] != jobs["model"]
                or set(jobs) != active
                or row["frames"] != frames
                or frames < target
                or any(row[k] <= 0 for k in counters)
            ):
                raise ValueError("incomplete local phase")
            if observe:
                observations[phase] = _observe_tree(row.get("observation"), sum(displayed))
            if timing:
                from .renderer_timing import count

                diagnostics[phase] = count(
                    row.get("timeline"), timed_frames, row["observation"]["duration_ms"]
                )
                timed_frames.clear()
            expected = (frames - 1) * 1000
            cadence[phase] = {
                "intervals": frames - 1,
                "expected_ms": expected,
                "ipc_drift_ms": sum(sent) - expected,
                "display_drift_ms": sum(displayed) - expected,
                "peak_abs_ipc_drift_ms": _peak_drift(sent),
                "peak_abs_display_drift_ms": _peak_drift(displayed),
                "min_ipc_gap_ms": min(sent),
                "min_display_gap_ms": min(displayed),
            }
            completed.append(phase)
            frames = 0
            displayed.clear()
            sent.clear()
            jobs.clear()
        else:
            raise ValueError("unexpected or failed local operation")
    return {
        "completed": ended
        and target >= 100
        and completed == phases
        and all(covered[p] for p in phases),
        "phases": completed,
        "workload": workload,
        "overlap_frames": dict(covered),
        "cadence": cadence,
        **({"process_observations": observations} if observe else {}),
        **({"renderer_timing": diagnostics} if timing else {}),
        "summary": summarize(times),
    }


def continuous(rows: list[Record]) -> Record:
    """Validate one real-time stream independently of segmented restart tests."""
    if not rows or rows[0].get("kind") != "start" or rows[-1].get("kind") != "end":
        raise ValueError("missing session boundary")

    def number(row: Record, key: str, minimum: int = 0) -> int:
        value = row.get(key)
        if type(value) is not int or value < minimum:
            raise ValueError(f"invalid {key}")
        return value

    first, end = rows[0], rows[-1]
    mode = first.get("mode")
    if mode not in ("bridge", "display"):
        raise ValueError("unknown mode")
    display = mode == "display"
    last, mid = 28200, 18128
    limit = last - mid if display else last
    count = number(first, "count", 2)
    start = number(first, "start")
    if count > limit or start != (mid if display else last - count):
        raise ValueError("wrong start for this duration")
    if number(first, "quotes") != 13 or number(first, "indices") != 3:
        raise ValueError("wrong tape")
    if number(end, "subscriptions") or number(end, "sequence") != start + count:
        raise ValueError("incomplete shutdown")

    samples = [first]
    elapsed = 0
    gaps, drift, ready, next_frame = [], [], [], []
    totals: Counter[str] = Counter()
    cursor = 1
    for i in range(count):
        row = rows[cursor]
        seq = start + i + 1
        if row.get("kind") != "tick" or number(row, "sequence") != seq:
            raise ValueError("missing, duplicate or misplaced tick")
        stamp = number(row, "elapsed_us")
        if not i:
            if stamp or "gap_us" not in row or row["gap_us"] is not None:
                raise ValueError("first tick must be the origin")
        else:
            gap = number(row, "gap_us", 1)
            if gap != stamp - elapsed:
                raise ValueError("inconsistent gap")
            gaps.append(gap / 1000)
        elapsed = stamp
        drift.append((elapsed - i * 1_000_000) / 1000)
        if display:
            ready.append(number(row, "ready_ms"))
            next_frame.append(number(row, "next_ms", ready[-1]))
        else:
            for key in ("quotes", "indices", "discoveries"):
                value = number(row, key)
                if key != "discoveries" and value > first[key]:
                    raise ValueError("too many changes")
                totals[key] += value
        cursor += 1
        if (i + 1) % 60 == 0 and i + 1 < count:
            sample = rows[cursor]
            if sample.get("kind") != "sample" or number(sample, "sequence") != seq:
                raise ValueError("wrong process checkpoint")
            samples.append(sample)
            cursor += 1
    if cursor != len(rows) - 1:
        raise ValueError("extra records")
    samples.append(end)
    counters = ("processes", "pssKiB", "threads", "descriptors")
    denied = 0
    for row in samples:
        if "resource_error" in row:
            if (
                count == limit
                or row["resource_error"] not in ("EACCES", "EPERM")
                or any(k in row for k in counters)
            ):
                raise ValueError("missing or partial process measurements")
            denied += 1
        else:
            for key in counters:
                number(row, key, 1)
    resources = {}
    if not denied:
        for name in counters:
            values = [r[name] for r in samples]
            resources[name] = dict(
                start=values[0], end=values[-1], peak=max(values), minimum=min(values)
            )

    def timing(values: list[float]) -> Record:
        ordered = sorted(values)
        return dict(
            n=len(ordered),
            min_ms=ordered[0],
            median_ms=median(ordered),
            p95_ms=ordered[math.ceil(0.95 * len(ordered)) - 1],
            max_ms=ordered[-1],
        )

    peak = max(range(count), key=lambda i: abs(drift[i]))
    return {
        "completed": count == limit and elapsed >= (limit - 1) * 900_000,
        "mode": mode,
        "ticks": count,
        "first_sequence": start + 1,
        "last_sequence": start + count,
        "elapsed_ms": elapsed / 1000,
        "drift_ms": drift[-1],
        "peak_abs_drift_ms": abs(drift[peak]),
        "peak_sequence": start + peak + 1,
        "gap": timing(gaps),
        "checkpoints": len(samples) - 2,
        "denied_checkpoints": denied,
        "resources": resources,
        **(
            {"ready": timing(ready), "next": timing(next_frame)}
            if display
            else {"changes": dict(totals)}
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = {
        "desktop": desktop,
        "scale": scale,
        "startup": startup,
        "soak": soak,
        "stream": stream,
        "history": history,
        "mixed": mixed,
        "local-load": local_load,
        "continuous": continuous,
    }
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
