"""Replay the source-only startup experiment. Never combine values across runners."""

import argparse
import json
import re
from pathlib import Path
from statistics import median

from .startup_desktop import ARMS, MODULES, ORDER, PINS, ROUNDS

BASE = (
    "entry",
    "uvicorn",
    "api",
    "routes",
    "protocol",
    "store",
    "health",
    "preferences",
    "snapshot",
    "editions",
)
PILOT = ("firstPilot", "secondPilot")
HERE = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance/startup"


def require(ok: bool) -> None:
    if not ok:
        raise ValueError("桌面启动记录的版本、次序或字段不完整")


def parse(path: Path) -> dict:
    def unique(pairs):
        require(len(dict(pairs)) == len(pairs))
        return dict(pairs)

    require(path.stat().st_size <= 65536)
    return json.loads(path.read_bytes(), object_pairs_hook=unique)


def counters(items: list) -> None:
    require(all(type(v) is int and 0 < v <= 45_000_000 for v in items))


def inspect(data: dict, candidate: str) -> dict[str, list[dict]]:
    require(type(data) is dict and data.keys() == {"commits", "importsUs", "samples"})
    require(re.fullmatch("[a-f0-9]{40}", candidate) is not None)
    require(data["commits"] == {**PINS, "candidate": candidate})
    imports = data["importsUs"]
    require(type(imports) is dict and set(imports) == set(ARMS))
    for times in imports.values():
        require(type(times) is dict)
        require({"apps.server.api", "apps.server.local"} <= times.keys() <= set(MODULES))
        counters(list(times.values()))
    arms: dict[str, list[dict]] = {a: [] for a in ARMS}
    rows = data["samples"]
    require(type(rows) is list and len(rows) == len(ARMS) * ROUNDS)
    for n, item in enumerate(rows):
        cycle, pos = divmod(n, len(ARMS))
        arm = ARMS[ORDER[cycle % len(ORDER)][pos]]
        require(type(item) is dict and item.keys() == {"round", "arm", "us"})
        require(type(item["round"]) is int and item["round"] == cycle + 1 and item["arm"] == arm)
        stages = item["us"]
        require(
            type(stages) is dict and stages.keys() == set(BASE if arm == "p18" else BASE + PILOT)
        )
        for pair in stages.values():
            require(type(pair) is list and len(pair) == 2)
            counters(pair)
        arms[arm].append(stages)
    return arms


def distribution(values: list[int]) -> dict:
    require(len(values) == ROUNDS)
    ordered = sorted(values)
    return {
        "median": median(values),
        "p95": ordered[(95 * len(values) - 1) // 100],
        "max": ordered[-1],
    }


def report(data: dict, candidate: str) -> dict:
    arms = inspect(data, candidate)
    timings, paired = {}, {}
    for index, label in enumerate(("wallUs", "cpuUs")):
        values = {}
        for arm, samples in arms.items():
            groups = {**{key: (key,) for key in BASE}, "start": BASE}
            if arm != "p18":
                groups.update({**{key: (key,) for key in PILOT}, "throughFirst": BASE + PILOT[:1]})
            values[arm] = {
                key: [sum(row[step][index] for step in steps) for row in samples]
                for key, steps in groups.items()
            }
        timings[label] = {
            a: {key: distribution(t) for key, t in series.items()} for a, series in values.items()
        }
        paired[label] = {}
        for key, after in values["candidate"].items():
            diff = [y - x for x, y in zip(values["before"][key], after, strict=True)]
            paired[label][key] = {
                "median": median(diff),
                "faster": sum(v < 0 for v in diff),
                "equal": diff.count(0),
                "slower": sum(v > 0 for v in diff),
            }
    return {"commits": data["commits"], "arms": timings, "candidateMinusBefore": paired}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("candidate", help="预先指定的候选提交 SHA")
    args = parser.parse_args()
    print(json.dumps(report(parse(args.data), args.candidate), indent=2))
