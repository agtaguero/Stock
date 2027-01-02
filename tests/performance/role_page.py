"""Build the standalone comparison only from complete, replayed eight-hour traces."""

import argparse
from pathlib import Path

from .inputs_p19 import require
from .offline_page import with_data
from .role_memory import COLUMNS, GROUPS, report

FOLDER = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
TEMPLATE = Path(__file__).with_name("role-page.html")
DETAILS = ("switch_us", "first_us", "last_us", "normal_intervals_us", "restart_intervals_us")


def compact(data: dict) -> dict:
    trials = data["groups"]
    require(set(trials) == set(GROUPS))
    require(len({run["sha256_jsonl"] for run in trials.values()}) == len(GROUPS), "Repeated run")
    groups = {}
    for code, run in trials.items():
        require((run["version"], run["picker"]) == GROUPS[code])
        require(
            (run["cycles"], run["restarts"], run["reviews"], run["secondary"]) == (480, 24, 120, 96)
        )
        require(run["ms"] >= 28_800_000 - 5)
        memory = {}
        for role, measurements in run["memory"].items():
            memory[role] = {}
            for field in COLUMNS:
                raw = measurements[field]
                memory[role][field] = {
                    k: raw[k]
                    for k in (
                        "after_warmup",
                        "last_30",
                        "earlier_30",
                        "delta",
                        "earlier_delta",
                        "sum_delta_30",
                        "hourly",
                        "peak_idle",
                        "peak_review",
                    )
                }
                memory[role][field]["idle_minus_review"] = raw["idle_minus_review"]["median"]
        groups[code] = {
            "digest": run["sha256_jsonl"],
            "ticks": run["ticks"],
            "memory": memory,
            "timing": {
                k: {s: run[k][s] for s in ("count", "median", "p95", "p99", "max")} for k in DETAILS
            },
            "missing": sum(len(run[k]["missed"]) for k in DETAILS[-2:]),
            "service_missing": run["service_change_missing"],
            "service_extra": run["service_change_extra"],
            "unusual_counts": len(run["unusual_counts"]),
            "changes": {role: len(indices) for role, indices in run["role_changes"].items()},
        }
    return {
        "groups": groups,
        "paired": {
            method: {
                item: {key: comparison[key] for key in ("median", "faster", "slower", "same")}
                for item, comparison in pair.items()
            }
            for method, pair in data["paired"].items()
        },
    }


def render(folder: Path = FOLDER) -> str:
    trials = {
        name: compact(report(folder / directory))
        for name, directory in (("first", "processes"), ("reverse", "processes-reverse"))
    }
    digests = {r["digest"] for trial in trials.values() for r in trial["groups"].values()}
    require(len(digests) == 2 * len(GROUPS), "Repeated trace in second trial")
    return with_data(TEMPLATE, "__PROCESS_REPORT__", trials)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    output = FOLDER / "process-split.html"
    require(not output.is_symlink() and output.resolve().parent == FOLDER)
    result = render().encode()
    if args.write:
        output.write_bytes(result)
    else:
        require(output.read_bytes() == result, "Rebuild process comparison")
    print(output.name, len(result))
