"""Synthetic daily statements for two cloud-only roles. Never reads a real account."""

import argparse
import json
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HEADER = "day,route,host,mode,grant,model,tier,licensed,listed,fields,background,week,reset,shortLeft,shortKeep,weekLeft,weekKeep,bJobs,bDone,dirJobs,dirDone,requests,tools,failed,timeouts,pending,peakSec,personal,extraFen"
START = date(2027, 1, 4)
CASES = ("desk", "closed", "server", "unverified", "pending", "gap", "openai", "deepseek", "qwen")
Row = dict[str, int | str]


def fixture(case: str) -> list[Row]:
    if case not in CASES:
        raise ValueError("unknown example")
    rows: list[Row] = []
    for i in range(1, 15):
        if case == "gap" and i == 6:
            continue
        active = i not in {6, 13}
        b = (1 + i % 2) if active else 0
        manager = int(active)
        tools = int(i in (1, 3, 7, 10, 12))
        route = case if case in {"openai", "qwen", "deepseek"} else "plan"
        row: Row = dict(
            day=(START + timedelta(days=i - 1)).isoformat(),
            route=route,
            host="linux" if case == "server" else "desk",
            mode="closed" if case == "closed" else "unattended" if case == "server" else "open",
            grant="G002" if case == "server" else "G001",
            model="V001",
            tier="T01",
            licensed=1,
            listed=1,
            fields=1,
            background=0 if case == "server" else 1,
            week=1 if i < 7 else 2,
            reset=int(i == 7 and case != "unverified"),
            shortLeft=3 if i == 9 and case == "desk" else 4 + i % 3,
            shortKeep=4,
            weekLeft=24 - 2 * ((i + 1) % 7),
            weekKeep=10,
            bJobs=b,
            bDone=b,
            dirJobs=manager,
            dirDone=manager,
            requests=b + manager + tools,
            tools=tools,
            failed=0,
            timeouts=0,
            pending=0,
            peakSec=(4 * i if active else 0),
            personal=0,
            extraFen=0,
        )
        if route != "plan":
            row.update(
                week="?",
                reset="?",
                shortLeft="?",
                shortKeep="?",
                weekLeft="?",
                weekKeep="?",
                licensed=0,
            )
            if i == 7:
                row["extraFen"] = {"openai": 17, "deepseek": 23, "qwen": 29}[route]
        if case == "pending":
            if i == 2:
                row.update(bDone=b - 1, failed=1)
            if i == 4:
                row.update(dirDone=0, timeouts=1, peakSec="?")
            if i == 8:
                row.update(bDone=b - 1, pending=1, extraFen="?", shortLeft="?", weekLeft="?")
            if i == 9:
                row.update(extraFen=2)
        rows.append(row)
    return rows


def table(rows: list[Row]) -> str:
    fields = HEADER.split(",")
    return HEADER + "\n" + "".join(",".join(str(r[c]) for c in fields) + "\n" for r in rows)


def expected(rows: list[Row]) -> Row:
    """Independent column reductions. The fixtures, not the browser parser, are inputs."""
    dates = [date.fromisoformat(str(r["day"])) for r in rows]
    span = (dates[-1] - dates[0]).days + 1
    rolled = set()
    incomplete = set()
    stop = set()
    prior = None
    for i, r in enumerate(rows):
        if prior is not None:
            if (dates[i] - dates[i - 1]).days != 1:
                incomplete.add(i)
            elif r["route"] == "plan" and r["week"] != prior["week"]:
                if r["reset"] == 1 and int(r["week"]) == 1 + int(prior["week"]):
                    rolled.add(i)
                else:
                    incomplete.add(i)
        prior = r
        for key in ["licensed", "listed", "fields"] + (
            ["background"] if r["mode"] != "open" else []
        ):
            if r[key] == 0:
                stop.add(i)
            if r[key] == "?":
                incomplete.add(i)
        if r["personal"] == 1 or r["extraFen"] != "?" and int(r["extraFen"]) > 0:
            stop.add(i)
        if (
            r["personal"] == "?"
            or r["extraFen"] == "?"
            or r["peakSec"] == "?"
            or any(r[k] for k in ("failed", "timeouts", "pending"))
        ):
            incomplete.add(i)
        if r["route"] == "plan":
            for key in ("short", "week"):
                if "?" in (r[key + "Left"], r[key + "Keep"]):
                    incomplete.add(i)
                elif int(r[key + "Left"]) < int(r[key + "Keep"]):
                    stop.add(i)
    fields = "bJobs bDone dirJobs dirDone requests tools failed timeouts pending".split()
    result: Row = {k: sum(int(r[k]) for r in rows) for k in fields}
    status = "review"
    if span < 7 or not rolled or incomplete or not result["dirDone"] or not result["bDone"]:
        status = "incomplete"
    if stop or rows[0]["route"] != "plan":
        status = "stop"
    result.update(
        span=span,
        logged=len(rows),
        gaps=span - len(rows),
        resets=len(rolled),
        peak=max(int(r["peakSec"]) for r in rows if r["peakSec"] != "?"),
        knownFen=sum(int(r["extraFen"]) for r in rows if r["extraFen"] != "?"),
        unknownFees=sum(r["extraFen"] == "?" for r in rows),
        stopDays=len(stop),
        waitDays=len(incomplete),
        result=status,
    )
    return result


def files() -> dict[str, str]:
    cases = {case: fixture(case) for case in CASES}
    oracle = {
        case: [expected(rows[:n]) for n in range(1, len(rows) + 1)] for case, rows in cases.items()
    }
    return {
        "docs/evidence/p2/cloud-trial.csv": table(cases["desk"]),
        "docs/evidence/p2/cloud-trial.json": json.dumps(
            {k: table(v) for k, v in cases.items()}, separators=(",", ":")
        )
        + "\n",
        "tests/contracts/cloud-trial-result.json": json.dumps(oracle, separators=(",", ":")) + "\n",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    for name, content in files().items():
        if args.write:
            (ROOT / name).write_text(content, encoding="utf-8")
        if (ROOT / name).read_bytes() != content.encode():
            raise ValueError(name)
        print(name, len(content))
