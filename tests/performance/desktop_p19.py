"""Validate and summarize the P1.8 and P1.9 desktop trial files, without profile details."""

import json
import math
from pathlib import Path

from .inputs_p19 import read, require, unique, verify_summary
from .summary import desktop

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
ORDER = ("p19", "p18", "p18-repeat", "p19-repeat")
_COUNTERS = {"processes", "pssKiB", "threads", "descriptors"}
_INTERACTION = {"status", "from_ms", "until_ms", "ready_ms", "next_ms"}
_LAUNCH = {"status", "ms", "pre_search_ms", "visible_ms"}
_FIELDS = {
    "first_launch": _LAUNCH,
    "launch": _LAUNCH,
    "warmup": _COUNTERS | {"width", "height", "dpr"},
    "load_mount": _COUNTERS | {"status", "ms"},
    "restart_to_tick": {"status", "interrupted_ms", "ms"},
    "animation": {"kind", "from_ms", "until_ms", "intervals_ms"},
    "scheduler": {
        "count",
        "delayed",
        "truncated",
        "max_ms",
        "period_ms",
        "threshold_ms",
        "intervals_ms",
    },
    "end": _COUNTERS | {"timed_launch"},
}
_ORDER = (
    ["first_launch"]
    + ["launch"] * 20
    + ["warmup"]
    + ["switch"] * 100
    + ["animation"]
    + ["drag"] * 100
    + ["animation", "release"]
    + ["search"] * 100
    + ["load_mount"]
    + ["load"] * 100
    + ["animation"]
    + ["restart_to_tick"] * 20
    + ["animation", "animation", "scheduler", "end"]
)
_ANIMATIONS = ["switch", "drag", "scroll_with_worker", "drawer", "scale"]


def _time(value: object) -> bool:
    return (
        type(value) in (int, float)
        and isinstance(value, (float, int))
        and math.isfinite(value)
        and 0 <= value < 2**53
    )


def _counters(rows: list[dict], order: list[str]) -> None:
    animations = []
    for name, row in zip(order, rows, strict=True):
        require(type(row) is dict and row.get("name") == name)
        fields = _FIELDS.get(name, _INTERACTION) | {"name"}
        if row.get("kind") in ("drawer", "scale"):
            fields.add("iterations")
            require(row.get("iterations") == 100)
        require(row.keys() == fields, "Unrecognized desktop field")
        require(row.get("status", "ok") == "ok")
        for key, value in row.items():
            if key in ("name", "status", "kind"):
                continue
            if key == "intervals_ms":
                require(type(value) is list)
                if name == "animation":
                    require(all(_time(v) for v in value))
                else:
                    require(
                        all(
                            type(p) is list and len(p) == 2 and all(_time(t) for t in p)
                            for p in value
                        )
                    )
            elif key in ("timed_launch", "truncated"):
                require(type(value) is bool and (key != "timed_launch" or value))
            else:
                require(_time(value))
        if name == "animation":
            animations.append(row["kind"])
        if "next_ms" in row:
            require(row["next_ms"] >= row["ready_ms"] >= 0)
        if "until_ms" in row:
            require(row["until_ms"] >= row["from_ms"])
        if "processes" in row:
            require(all(type(row[k]) is int and row[k] > 0 for k in _COUNTERS))
        if name == "warmup":
            require((row["width"], row["height"], row["dpr"]) == (1364, 900, 1))
    require(animations == _ANIMATIONS[: order.count("animation")])


def interrupted(rows: list[dict]) -> dict:
    """Before restart tests, Escape dismissed only the inner load sheet."""
    require(bool(rows) and rows[-1] == {"name": "load", "status": "failure"})
    _counters(rows[:-1], _ORDER[: _ORDER.index("restart_to_tick")])
    result = desktop(rows)
    require(not result["completed"])
    return result


def checked(rows: list[dict]) -> dict:
    _counters(rows, _ORDER)
    result = desktop(rows)
    require(result["completed"])
    return result


def replay(folder: Path = ROOT) -> dict:
    interrupted(read(folder / "p19-desktop-interrupted.jsonl"))
    results = {}
    traces = set()
    for label in ("p18-initial", *ORDER):
        trace = folder / f"{label}-desktop.jsonl"
        data = checked(read(trace))
        traces.add(trace.read_bytes())
        saved = json.loads(
            (folder / f"{label}-desktop.json").read_bytes(), object_pairs_hook=unique
        )
        verify_summary(saved, data)
        if label in ORDER:
            results[label] = data
    require(len(traces) == len(ORDER) + 1, "Repeated desktop trace")
    return results


if __name__ == "__main__":
    for name, data in replay().items():
        for key in (
            "launch",
            "switch.next_ms",
            "search.next_ms",
            "drag.next_ms",
            "load.next_ms",
            "restart_to_tick",
        ):
            values = data["summary"][key]
            print(
                name, key, *(values[field] for field in ("valid", "median_ms", "p95_ms", "max_ms"))
            )
