"""Reconcile memory by role and latency in the registered P1.9 and P1.9.8 workload."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
from statistics import median

from .inputs_p19 import (
    CYCLES,
    WINDOWS,
    metrics_for,
    number,
    read,
    require,
    serialize,
    stats,
    unique,
    verify_summary,
)

BUILDS = {"p19": "1.0.0-alpha.1.p1.9", "p198": "1.0.0-alpha.1.p1.9.8"}
METHODS = ("native", "inline")
GROUPS = {f"{name}-{p}": (version, p) for name, version in BUILDS.items() for p in METHODS}
ROLES = {"main": 1, "renderer": 1, "gpu": 1, "utility": 1, "zygote": 2, "server": 1}
COLUMNS = (
    "processes",
    "pssKiB",
    "anonKiB",
    "fileKiB",
    "shmemKiB",
    "privateKiB",
    "threads",
    "descriptors",
)
SNAPSHOTS = frozenset({"start", "idle", "review", "end"})


def verify_roles(row: dict) -> None:
    """No command names, process identifiers, profiles, or unrecognized counters."""
    detail = row.get("roles")
    require(type(detail) is dict and detail.keys() == {"memory", "changed"})
    memory, changed = detail["memory"], detail["changed"]
    require(type(memory) is dict and memory.keys() == ROLES.keys())
    require(type(changed) is list and changed == [r for r in ROLES if r in changed])
    if row["phase"] == "start":
        require(not changed)
    for role, values in memory.items():
        require(type(values) is list and len(values) == len(COLUMNS))
        count, total, anon, file, shared, private, threads, descriptors = map(number, values)
        require(count <= 1024 and max(values) < 2**40)
        if role in ("server", "main"):
            require(count == 1, "Expected one main process and one service")
        if role == "renderer":
            require(count > 0, "Missing renderer")
        if count:
            require(total > 0 and threads >= count)
            require(private <= total and 0 <= total - anon - file - shared <= 2 * count)
        else:
            require(not any(values))
    for col in ("processes", "pssKiB", "threads", "descriptors"):
        require(
            sum(arr[COLUMNS.index(col)] for arr in memory.values()) == row[col],
            "Mismatch with aggregate",
        )


def without_roles(rows: list[dict]) -> list[dict]:
    records = []
    for row in rows:
        require(type(row) is dict and type(row.get("phase")) is str)
        if row["phase"] in SNAPSHOTS:
            verify_roles(row)
            records.append({k: v for k, v in row.items() if k != "roles"})
        else:
            require("roles" not in row)
            records.append(row)
    return records


def _component(idle: list[int], review: dict[int, int]) -> dict:
    windows = {label: idle[a - 1 : b] for label, (a, b) in WINDOWS.items()}
    initial = windows["after_warmup"]
    final = windows["last_30"]
    require(len(initial) == len(final) == 30)
    # Preserve the exact numerator of the mean delta to allow additive decomposition.
    return {
        **{name: median(v) for name, v in windows.items()},
        "delta": median(final) - median(initial),
        "earlier_delta": median(windows["earlier_30"]) - median(initial),
        "sum_delta_30": sum(final) - sum(initial),
        "hourly": [median(idle[n : n + 60]) for n in range(0, CYCLES, 60)],
        "peak_idle": max(idle),
        "peak_review": max(review.values()),
        "idle_minus_review": stats([idle[n - 1] - v for n, v in review.items()]),
    }


def group_summary(rows: list[dict], group: str) -> dict:
    common = metrics_for(without_roles(rows), *GROUPS[group])
    phases = {stage: [r for r in rows if r["phase"] == stage] for stage in ("idle", "review")}
    baseline = phases["idle"]
    readings = phases["review"]
    by_role = {}
    for role in (*ROLES, "all"):

        def column(row: dict, index: int, key: str = role) -> int:
            values = row["roles"]["memory"]
            if key == "all":
                return sum(v[index] for v in values.values())
            return values[key][index]

        by_role[role] = {}
        for i, name in enumerate(COLUMNS):
            by_role[role][name] = _component(
                [column(r, i) for r in baseline],
                {r["cycle"]: column(r, i) for r in readings},
            )
    for key in COLUMNS:
        require(
            sum(by_role[r][key]["sum_delta_30"] for r in ROLES)
            == by_role["all"][key]["sum_delta_30"]
        )
    require(all(by_role["all"][k]["delta"] == v["delta"] for k, v in common["resources"].items()))
    changes = {key: [r["cycle"] for r in baseline if key in r["roles"]["changed"]] for key in ROLES}
    expected = set(range(1, CYCLES + 1, 20))
    changed = set(changes["server"])
    return {
        **common,
        "memory": by_role,
        "role_changes": changes,
        "service_change_missing": sorted(expected - changed),
        "service_change_extra": sorted(changed - expected),
        "unusual_counts": [
            [r["phase"], r["cycle"], name, values[0]]
            for r in rows
            if r["phase"] in SNAPSHOTS
            for name, values in r["roles"]["memory"].items()
            if values[0] != ROLES[name]
        ],
    }


def paired(before: list, after: list) -> dict:
    require(len(before) == len(after) == 120)
    result = {}
    for i, kind in enumerate(("first", "last")):
        diff = [y[i] - x[i] for x, y in zip(before, after, strict=True)]
        result[kind + "_us"] = {
            **stats(diff),
            "faster": sum(n < 0 for n in diff),
            "same": diff.count(0),
            "slower": sum(n > 0 for n in diff),
            "slowest_cycles": [4 * i + 1 for i, n in enumerate(diff) if n == max(diff)],
        }
    return result


def report(directory: Path, output: Path | None = None) -> dict:
    groups = {}
    durations = {}
    exported = {}
    for key in GROUPS:
        source = directory / (key + (".jsonl" if output else ".jsonl.gz"))
        rows = read(source)
        summary = group_summary(rows, key)
        raw = serialize(rows)
        groups[key] = {"sha256_jsonl": hashlib.sha256(raw).hexdigest(), **summary}
        durations[key] = [r["queries"] for r in rows if r["phase"] == "review"]
        if output:
            exported[key] = gzip.compress(raw, mtime=0)
    result = {
        "groups": groups,
        "paired": {p: paired(durations["p19-" + p], durations["p198-" + p]) for p in METHODS},
    }
    if output:
        output.mkdir(parents=True, exist_ok=False)
        for key, content in exported.items():
            (output / (key + ".jsonl.gz")).write_bytes(content)
        (output / "summary.json").write_text(json.dumps(result, indent=2) + "\n", encoding="ascii")
    else:
        expected = json.loads((directory / "summary.json").read_bytes(), object_pairs_hook=unique)
        verify_summary(expected, result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--export", type=Path)
    args = parser.parse_args()
    data = report(args.directory, args.export)
    for name, values in data["groups"].items():
        print(name, values["cycles"], values["sha256_jsonl"])
    print(json.dumps(data["paired"]))
