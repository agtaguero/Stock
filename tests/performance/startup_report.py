"""Replay the source-only startup experiment. Never combine values across runners."""

import argparse
import json
import re
from pathlib import Path
from statistics import median

from .startup_desktop import ARMS, LATER, MODULES, ORDER, PINS, ROUNDS, WORKERS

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
PAIR = ("firstPair", "secondPair")
ORIGINAL = {
    "c706c217c7dd47ff00c4f4e6cb46bf2b6506262a",
    "8b4fce97610005890b96ab74736b0cad23d6ee08",
}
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
    require(re.fullmatch("[a-f0-9]{40}", candidate) is not None)
    extended = candidate not in ORIGINAL
    fields = {"commits", "importsUs", "samples"}
    if extended:
        fields.add("workers")
    require(type(data) is dict and data.keys() == fields)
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
        expected = BASE if arm == "p18" else BASE + PILOT
        if extended and arm in LATER:
            expected += PAIR
        require(type(stages) is dict and stages.keys() == set(expected))
        for pair in stages.values():
            require(type(pair) is list and len(pair) == 2)
            counters(pair)
        arms[arm].append(stages.copy())
    if extended:
        jobs = data["workers"]
        require(type(jobs) is list and len(jobs) == len(WORKERS) * len(LATER) * ROUNDS)
        for n, row in enumerate(jobs):
            action, slot = divmod(n, len(LATER) * ROUNDS)
            cycle, index = divmod(slot, len(LATER))
            arm = (LATER if cycle % 4 in (0, 3) else LATER[::-1])[index]
            require(type(row) is dict and row.keys() == {"action", "round", "arm", "us"})
            require(row["action"] == WORKERS[action] and row["arm"] == arm)
            require(type(row["round"]) is int and row["round"] == cycle + 1)
            require(type(row["us"]) is list and len(row["us"]) == 2)
            counters(row["us"])
            arms[arm][cycle][WORKERS[action]] = row["us"]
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
            if arm in LATER and "workers" in data:
                groups.update(
                    {
                        **{key: (key,) for key in PAIR + WORKERS},
                        "throughPair": BASE + PILOT + PAIR[:1],
                    }
                )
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
