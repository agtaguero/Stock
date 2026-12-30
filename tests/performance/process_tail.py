"""Compare process PSS in three consecutive blocks of twenty one-minute cycles."""

import argparse
import csv
import json
from pathlib import Path
from statistics import median
from typing import TextIO

from .summary import continuous, soak

ROLES = ("main", "renderer", "server", "gpu", "utility", "zygote")
FIELDS = ("pss", "anon", "file", "shmem")
WINDOWS = range(420, 480)
OFFSETS = (45, 55)
BOTH_END = 459
COMMON = {
    "cycle",
    "target",
    "prior_ms",
    "anchor_ms",
    "offset_ms",
    "phase",
    "mixed",
    "cost_us",
    "bridge_state",
}


def require(test: bool) -> None:
    if not test:
        raise ValueError("incomplete or inconsistent process sample")


def counters(sample: dict) -> dict:
    require(isinstance(sample, dict) and set(sample) == {"readings", "changed"})
    values, changed = sample["readings"], sample["changed"]
    require(isinstance(changed, list) and all(type(s) is str and s in ROLES for s in changed))
    require(len(set(changed)) == len(changed))
    require(isinstance(values, dict) and set(values) == set(ROLES))
    for nums in values.values():
        require(isinstance(nums, list) and len(nums) == len(FIELDS))
        require(all(type(n) is int and 0 <= n <= 32 * 1024**2 for n in nums))
        # /proc reports each proportional counter in KiB rounded separately.
        require(nums[0] > 0 and abs(nums[0] - sum(nums[1:])) <= 6)
    return {**values, "tree": [sum(counts) for counts in zip(*values.values(), strict=True)]}


def samples(rows: list[dict]) -> list[dict]:
    require(len(rows) == len(WINDOWS) * len(OFFSETS))
    result = []
    previous = 0
    bridge_position = 0
    prior_state = "present"
    for cycle in WINDOWS:
        check = None
        paired = cycle <= BOTH_END
        for i, target in enumerate(OFFSETS):
            row = rows[(cycle - WINDOWS.start) * 2 + i]
            require(
                isinstance(row, dict)
                and set(row) == COMMON | ({"bridge", "sequence"} if paired else set())
            )
            for field in ("cycle", "target", "prior_ms", "anchor_ms", "offset_ms", "cost_us"):
                require(type(row[field]) is int)
            require(row["cycle"] == cycle and row["target"] == target)
            state = row["bridge_state"]
            require(state in ("present", "leaving", "absent"))
            require(not paired or state == "present")
            require(prior_state == "present" or state == "absent")
            prior_state = state
            require(row["phase"] == ("review" if (cycle - 1) % 5 == 0 else "playing"))
            require(target * 1000 <= row["offset_ms"] <= target * 1000 + 1500)
            require(
                0 < row["cost_us"] < 3_000_000
                and row["offset_ms"] * 1000 + row["cost_us"] < 59_000_000
            )
            require(0 < row["prior_ms"] < row["anchor_ms"] <= row["prior_ms"] + row["offset_ms"])
            if check is None:
                if previous:
                    require(60_000 - 1 <= row["prior_ms"] - previous <= 65_000)
                previous = row["prior_ms"]
                check = (previous, row["anchor_ms"])
            require(check == (row["prior_ms"], row["anchor_ms"]))
            if paired:
                seq = row["sequence"]
                require(
                    type(seq) is int
                    and seq > bridge_position
                    and abs(seq * 1000 - row["prior_ms"] - row["offset_ms"]) <= 15_000
                )
                bridge_position = seq
            for mode in ("mixed", "bridge") if paired else ("mixed",):
                c = counters(row[mode])
                replaced = row[mode]["changed"]
                if cycle == WINDOWS.start and i == 0:
                    require(not replaced)
                # The long mixed run replaces exactly one backend per block.
                expected = mode == "mixed" and i == 0 and cycle in (421, 441, 461)
                require(("server" in replaced) == expected)
                result.append(
                    dict(
                        cycle=cycle,
                        target=target,
                        mode=mode,
                        values=c,
                        changed=replaced,
                        sequence=row.get("sequence") if mode == "bridge" else None,
                        bridge_state=state,
                        prior_ms=row["prior_ms"],
                        anchor_ms=row["anchor_ms"],
                        phase=row["phase"],
                        offset_ms=row["offset_ms"],
                        cost_us=row["cost_us"],
                    )
                )
    return result


def report(rows: list[dict]) -> dict:
    group = samples(rows)
    blocks = []
    for mode in ("mixed", "bridge"):
        for start in (420, 440, 460):
            if mode == "bridge" and start > BOTH_END:
                continue
            for target in OFFSETS:
                subset = [
                    x
                    for x in group
                    if x["mode"] == mode
                    and x["target"] == target
                    and start <= x["cycle"] < start + 20
                ]
                require(len(subset) == 20)
                medians = {}
                for role in (*ROLES, "tree"):
                    medians[role] = [median(x["values"][role][i] for x in subset) for i in range(4)]
                blocks.append(
                    dict(
                        first=start,
                        last=start + 19,
                        mode=mode,
                        target=target,
                        median_kib=medians,
                        changes={role: sum(role in x["changed"] for x in subset) for role in ROLES},
                    )
                )
    return dict(
        completed=True,
        readings=len(group),
        points=len(rows),
        cost_us=sum(x["cost_us"] for x in rows),
        max_cost_us=max(x["cost_us"] for x in rows),
        max_offset_error_ms=max(x["offset_ms"] - x["target"] * 1000 for x in rows),
        blocks=blocks,
    )


def align(rows: list[dict], mixed: list[dict], bridge: list[dict]) -> list[dict]:
    """Keep the separate host-side snapshot and the nearest scheduled sample distinct."""
    soak_info, stream = soak(mixed), continuous(bridge)
    require(
        soak_info["completed_8h"]
        and soak_info["cycles"] == 480
        and soak_info.get("reference_previews") == 96
    )
    require(stream["completed"] and stream["mode"] == "bridge" and stream["ticks"] == 28200)
    scheduled = {(r["cycle"], r["phase"]): r for r in mixed}
    snapshots = {r["sequence"]: r for r in bridge if r["kind"] == "sample"}
    result = samples(rows)
    for item in result:
        cycle = item["cycle"]
        before = scheduled[cycle - 1, "idle"]
        after = scheduled[cycle, "idle"]
        require(item["prior_ms"] == before["ms"])
        require(item["anchor_ms"] == scheduled[cycle, item["phase"]]["ms"])
        end = item["prior_ms"] + item["offset_ms"] + item["cost_us"] / 1000
        require(end < after["ms"] and after["windows"] == 1 and after["subscriptions"] == 0)
        if item["mode"] == "mixed":
            ref = after
        else:
            seq = item["sequence"]
            # The main run advances a little over 60s per round. The bridge is
            # independent, so use its own nearest minute, breaking ties backward.
            nearest = min(snapshots, key=lambda k: (abs(k - seq), k))
            require(abs(nearest - seq) <= 30)
            ref = snapshots[nearest]
            item["nearby_sequence"] = nearest
        require(ref["processes"] == 7)
        item["nearby_pss_kib"] = ref["pssKiB"]
    return result


def read(path: Path) -> list[dict]:
    return [json.loads(s) for s in path.read_bytes().splitlines()]


def export(root: Path, out: TextIO) -> None:
    rows = read(root / "process-tail.jsonl")
    if report(rows) != json.loads((root / "process-tail.json").read_bytes()):
        raise ValueError("process summary mismatch")
    aligned = align(rows, read(root / "soak.jsonl"), read(root / "bridge.jsonl"))
    writer = csv.writer(out, lineterminator="\n")
    keys = (
        "cycle",
        "target",
        "mode",
        "sequence",
        "bridge_state",
        "phase",
        "prior_ms",
        "anchor_ms",
        "offset_ms",
        "cost_us",
        "nearby_sequence",
        "nearby_pss_kib",
    )
    writer.writerow([*keys, "changed", *(f"{r}_{f}_kib" for r in ("tree", *ROLES) for f in FIELDS)])
    for sample in aligned:
        writer.writerow(
            [
                *(sample.get(k) for k in keys),
                "|".join(sample["changed"]),
                *(v for role in ("tree", *ROLES) for v in sample["values"][role]),
            ]
        )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path, help="endurance folder containing the process observations")
    p.add_argument(
        "--csv", type=Path, help="also check the complete long runs and export a new CSV"
    )
    args = p.parse_args()
    try:
        data = report(read(args.folder / "process-tail.jsonl"))
        if args.csv:
            import io

            b = io.StringIO(newline="")
            export(args.folder, b)
            with args.csv.open("x", encoding="utf-8", newline="") as output:
                output.write(b.getvalue())
        print(json.dumps(data, ensure_ascii=False, indent=2))
    except (KeyError, ValueError, OSError, TypeError) as e:
        p.error(str(e))
