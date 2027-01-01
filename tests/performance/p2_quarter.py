"""Public, entirely fictitious Q-LAG / 1 audit. Fixed signals, no data access."""

import argparse
import json
from collections.abc import Callable
from datetime import date
from hashlib import sha256
from pathlib import Path
from typing import cast

from services.simulation.p2_cases import CAPITALS, observation
from services.simulation.p2_cohort import CHANNELS, WAITS, Channel, Plan, Receipt
from services.simulation.p2_quarter import mark_path, notification, sessions, versus

REPORT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/quarter.json"
DAYS = sessions(2026, 4)
EXPENSE = 37500
BOOKS = ("BASE", "A", "B", "C", "D")
STRIDE = {"A": (20, 0, 17), "B": (4, 0, 2), "C": (6, 1, 4), "D": (4, 1, 3)}
TIMES = (1, 66, 99, 150, 345, 398, 929, 1005, 1850, 1955, 2100)


def price(index: int) -> int:
    if index < 0:
        return 2000
    return 1935 + index + 13 * abs(index % 16 - 8) + (19 * index) % 33


def proof(i: int, phone: bool) -> Receipt:
    # Distinguish delivery from proof. A late proof never reopens an expired plan.
    n = i // 2
    if n % 11 == 3:
        return Receipt(None, None)
    if n % 13 == 5:
        return Receipt(None, 8 if phone else 22)
    if phone:
        if n % 7 == 4:
            return Receipt(None, 19)
        return Receipt(7 + n % 13, 120 if n % 7 == 1 else 25)
    if n % 9 == 6:
        return Receipt(None, None)
    return Receipt(30 + (3 * n) % 23, 3000 if n % 8 == 7 else 55)


def orders(book: str) -> tuple[Plan, ...]:
    def schedule(i: int) -> tuple[bool, bool]:
        if book == "BASE":
            return i == 0, i == len(DAYS) - 1
        interval, first, last = STRIDE[book]
        return i % interval == first, i % interval == last

    return scheduled_orders(schedule)


def scheduled_orders(schedule: Callable[[int], tuple[bool, bool]]) -> tuple[Plan, ...]:
    records = []
    for i, day in enumerate(DAYS):
        buy, sell = schedule(i)
        if buy and sell:
            raise ValueError("only one signal per day")
        if not (buy or sell):
            continue
        anchor = price(i - 1)
        ticks = []
        for j, second in enumerate(TIMES):
            volume = 90000 if j == 0 else 500 * (1 + ((i + 9 * j) % 31))
            tick = anchor + (i * 17 + j * 11) % 47 - 23
            ticks.append(
                observation(
                    day,
                    j + 1,
                    second,
                    tick,
                    volume,
                    status="halted" if j and (i + 3 * j) % 17 == 0 else "trading",
                    delay=7 if j and (2 * i + j) % 19 == 0 else j % 3,
                    evidence="snapshot" if j and (i + 2 * j) % 13 == 0 else "print",
                )
            )
        stop = (2350, 1250, 2400, 525, 2300, 1750, 2500)[(i // 2) % 7]
        records.append(
            Plan(
                f"P{i + 1:03}",
                1,
                day,
                "buy" if buy else "sell",
                anchor + (40 if buy else -40),
                (1500, 2500),
                price(i),
                stop,
                "expiry",
                proof(i, True),
                proof(i, False),
                tuple(ticks),
            )
        )
    return tuple(records)


def path(book: str, principal: int = 200000, channel: Channel = "both", wait: int = 0) -> dict:
    marks: dict[date, int | None] = {day: price(i) for i, day in enumerate(DAYS)}
    return mark_path(2026, 4, marks, orders(book), principal, channel, wait)


def digest(data: object) -> str:
    return sha256(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def exercise() -> dict:
    trials = []
    for capital in CAPITALS:
        primary = path("BASE", capital)["summary"]
        b = path("B", capital)
        receipts = dict(
            phone=notification(orders("B"), b["orders"], "phone"),
            email=notification(orders("B"), b["orders"], "email"),
        )
        runs = []
        for book in BOOKS:
            for mode in CHANNELS:
                for wait in WAITS:
                    if (book != "B" and wait) or (not wait and mode != "both"):
                        continue
                    data = path(book, capital, cast(Channel, mode), wait)
                    result = data["summary"]
                    relative = (
                        versus(result, primary, EXPENSE, same_basis=True)
                        if book != "BASE"
                        else dict(gap=None, increment=None)
                    )
                    runs.append(
                        dict(
                            book=book,
                            mode=mode,
                            wait=wait,
                            summary=result,
                            relative=relative,
                            statuses=data["statuses"],
                            daily=digest(data["daily"]),
                            orders=digest(data["orders"]),
                        )
                    )
        trials.append(dict(capital=capital, runs=runs, receipts=receipts))
    return dict(
        experiment="Q-LAG / 1",
        sessions=len(DAYS),
        market=digest([[d.isoformat(), price(i)] for i, d in enumerate(DAYS)]),
        trials=trials,
    )


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    args = cli.parse_args()
    result = exercise()
    data = (json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n").encode()
    if args.write:
        REPORT.write_bytes(data)
    if REPORT.read_bytes() != data:
        raise SystemExit("Quarter reference differs. Verify before regenerating.")
    print(
        len(result["trials"]),
        "capitals of",
        len(result["trials"][0]["runs"]),
        "paths of",
        len(DAYS),
        "sessions",
    )


if __name__ == "__main__":
    main()
