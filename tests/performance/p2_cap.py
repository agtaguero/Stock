"""Q-CAP / 1. All schedules and policies are fixed in cap-trial.md."""

import argparse
import json
from typing import cast

from services.simulation.p2_cap import Policy, over, trial
from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import CHANNELS, WAITS, Channel, Plan
from services.simulation.p2_quarter import Close, summarize

from .p2_quarter import DAYS, digest, orders, price, scheduled_orders
from .p2_quarter import REPORT as QUARTER

REPORT = QUARTER.with_name("cap-trial.json")
SCHEDULES = ("B", "buys", "sells")


def signals(name: str) -> tuple[Plan, ...]:
    if name == "B":
        return orders(name)
    if name == "buys":
        return scheduled_orders(lambda i: (i % 6 in (0, 1, 2), i % 6 == 4))
    if name == "sells":
        return scheduled_orders(lambda i: (i % 7 in (1, 3), i % 7 in (0, 4, 5)))
    raise ValueError("unknown schedule")


def audit(plans: tuple[Plan, ...], capital: int, mode: Channel, wait: int, policy: Policy) -> dict:
    rows, checks = trial(plans, capital, wait, mode, policy)
    by_day = {p.day: row for p, row in zip(plans, rows, strict=True)}
    opening = cash = capital * 100
    held = 0
    unsafe = 0
    daily = []
    closes = []
    for i, day in enumerate(DAYS):
        trade = by_day.get(day)
        fees = filled = 0
        if trade is not None:
            cash, held = trade["cash"], trade["held"]
            fees = trade["fees"] or 0
            filled = int(bool(trade["filled"]))
        value = held * price(i)
        unsafe += over(cash, value)
        nav = cash + value
        if trade and trade["value"] != nav:
            raise ValueError("close differs")
        daily.append(
            [
                day.isoformat(),
                nav,
                value,
                fees,
                int(bool(trade)),
                filled,
                trade["status"] if trade else None,
                cash,
                held,
            ]
        )
        closes.append(Close(day, nav, value, fees, int(bool(trade)), filled))
    summary = summarize(2026, 4, opening, tuple(closes))
    blocked = sum(row["status"] == "blocked" for row in rows)
    trimmed = sum(0 < int(c[6]) < int(c[5]) for c in checks)
    excess = sum(int(c[5]) > 0 and over(int(c[7]), int(c[8])) for c in checks)
    if policy is not Policy.KEEP and (
        excess != blocked + trimmed or any(c[6] and over(int(c[9]), int(c[10])) for c in checks)
    ):
        raise ValueError("projection does not match disposition")
    return dict(
        summary=summary,
        daysOver=unsafe,
        excess=excess,
        blocked=blocked,
        trimmed=trimmed,
        unfilled=sum(row["status"] == "unfilled" for row in rows),
        daily=digest(daily),
        orders=digest(rows),
        checks=digest(checks),
    )


def exercise() -> dict:
    original = json.loads(QUARTER.read_bytes())
    totals = []
    trials = []
    for name in SCHEDULES:
        plans = signals(name)
        counts = {
            policy: dict(
                paths=0,
                unsafe=0,
                daysOver=0,
                plans=0,
                filled=0,
                excess=0,
                blocked=0,
                trimmed=0,
                unfilled=0,
            )
            for policy in Policy
        }
        for i, capital in enumerate(CAPITALS):
            for via in CHANNELS:
                for wait in WAITS:
                    if not wait and via != "both":
                        continue
                    results = []
                    for policy in Policy:
                        data = audit(plans, capital, cast(Channel, via), wait, policy)
                        if policy is Policy.KEEP and name == "B":
                            baseline = next(
                                r
                                for r in original["trials"][i]["runs"]
                                if (r["book"], r["mode"], r["wait"]) == (name, via, wait)
                            )
                            if any(
                                data[key] != baseline[key] for key in ("daily", "orders", "summary")
                            ):
                                raise ValueError("Q-LAG / 1 has changed")
                        c = counts[policy]
                        c["paths"] += 1
                        c["unsafe"] += bool(data["daysOver"])
                        c["plans"] += len(plans)
                        c["filled"] += data["summary"]["covered"]
                        for key in ("daysOver", "excess", "blocked", "trimmed", "unfilled"):
                            c[key] += data[key]
                        results.append(data)
                    trials.append(
                        dict(
                            schedule=name,
                            capital=capital,
                            mode=via,
                            wait=wait,
                            rows=digest(results),
                        )
                    )
        totals.append(dict(schedule=name, counts=counts))
    return dict(experiment="Q-CAP / 1", policies=list(Policy), totals=totals, trials=trials)


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    result = exercise()
    data = (json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n").encode()
    if cli.parse_args().write:
        REPORT.write_bytes(data)
    if REPORT.read_bytes() != data:
        raise SystemExit("Q-CAP / 1 has changed")
    print(
        len(result["trials"]), "groups of", len(Policy), "alternatives over", len(DAYS), "sessions"
    )


if __name__ == "__main__":
    main()
