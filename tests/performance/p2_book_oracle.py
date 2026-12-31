"""Independent order-book reference for deterministic, fictional timing cases.

This small O(n²) implementation judges each quote against every row that was
available earlier. No application imports, personal files, accounts or network.
"""

import csv
import io
import json
from dataclasses import dataclass, replace
from itertools import product
from random import Random

SECOND = 1_000_000
BASE_SEED = 190119
HEADER = (
    "source,symbol,trade_date,book_at,published_at,received_at,available_at,"
    "bid_fen,ask_fen,status,basis"
)


@dataclass(frozen=True)
class Tick:
    event: int
    ready: int
    bid: int | None = 2039
    ask: int | None = 2040
    status: str = "trading"


def clock(us: int | None, digits: int = 0) -> str:
    if us is None:
        return ""
    seconds, sub = divmod(us, SECOND)
    hours, part = divmod(seconds, 3600)
    minutes, seconds = divmod(part, 60)
    tail = "." + f"{sub:06}"[:digits] if digits else ""
    return f"{hours:02}:{minutes:02}:{seconds:02}{tail}"


def encode(tape: list[Tick], digits: int) -> str:
    buf = io.StringIO()
    buf.write(HEADER + "\n")
    writer = csv.writer(buf, lineterminator="\n")
    for tick in tape:
        occurred, ready = clock(tick.event, digits), clock(tick.ready, digits)
        writer.writerow(
            [
                "FIXED",
                "TEST19",
                "2026-03-27",
                occurred,
                occurred,
                ready,
                ready,
                tick.bid,
                tick.ask,
                tick.status,
                "raw",
            ]
        )
    return buf.getvalue()


def qualifies(tape: list[Tick], q: Tick, side: str, digits: int) -> bool:
    # Ignore every older event that was still in flight as a newer event
    # became observable. Do not use a later arrival to disqualify an earlier one.
    watermark = max((t.event for t in tape if t.ready < q.ready), default=-1)
    fresh = {t for t in tape if t.ready == q.ready and t.event > watermark}
    if fresh != {q}:
        return False
    if not (q.status == "trading" and q.ask and q.bid and q.bid < q.ask):
        return False
    if q.ask > 2040 if side == "buy" else q.bid < 2040:
        return False
    if q.ready + 10 ** (6 - digits) - 1 > q.event + 3 * SECOND:
        return False
    return any(
        opening * SECOND <= q.event <= q.ready < closing * SECOND
        for opening, closing in [(34200, 41400), (46800, 53820)]
    )


def decision(candidates: list[Tick], side: str, start: int | None, stop: int) -> list:
    if start is None:
        return ["送达未证实", None, None, None, None]
    if start >= stop:
        return ["计划已失效", start, None, None, None]
    possible = (q for q in candidates if q.event // SECOND > start // SECOND and q.ready < stop)
    first = min(possible, key=lambda q: q.ready, default=None)
    if first is None:
        return ["无合格报价", start, None, None, None]
    price = first.ask if side == "buy" else first.bid
    return ["候选报价", start, price, first.event, first.ready]


def tape_for(start: int, digits: int, rng: Random) -> list[Tick]:
    tape: list[Tick] = []
    step = 10 ** (6 - digits)
    for offset in (0, 70, 100, 310, 340, 910, 940, 1810, 1840):
        base = start + offset * SECOND
        for advance in (0, 1, 3):
            event = base + advance * SECOND + rng.randrange(SECOND // step) * step
            ready = event + rng.randrange(4 * SECOND // step + 1) * step
            tick = Tick(
                event, ready, rng.choice((2039, 2040, 2041)), rng.choice((2038, 2040, 2042))
            )
            fault = rng.randrange(10)
            if fault == 0:
                tick = replace(tick, status="halted")
            if fault == 1:
                tick = replace(tick, bid=None)
            if fault == 2:
                tick = replace(tick, ask=None)
            if fault == 3:
                tape.append(replace(tick, ask=2055))
            if fault == 4:
                tape.append(tick)
            if fault == 5:
                tape.append(replace(tick, ready=ready + SECOND))
            tape.append(tick)
        event = base + 10 * SECOND
        tape.append(Tick(event, event + SECOND, 2038, 2040))
        tape.append(Tick(event + 3 * SECOND, event + 3 * SECOND, 2040, 2042))
    rng.shuffle(tape)
    return tape


def scenarios() -> list[dict]:
    cases = []
    # Lunch and the final continuous trading minute are included.
    actors = [
        (10, 40),
        (40, 10),
        (10, 10),
        (10, None),
        (None, 40),
        (None, None),
        (1500, 1800),
        (0, 0),
    ]
    for seed, (side, digits, hour, (p, e)) in enumerate(
        product(("buy", "sell"), (0, 3, 6), (34200, 40500, 46800, 53400), actors), BASE_SEED
    ):
        start = hour * SECOND
        stop = min(start + 1500 * SECOND, 54000 * SECOND)
        phone = None if p is None else start + p * SECOND
        email = None if e is None else start + e * SECOND
        seen = start + 70 * SECOND
        tape = tape_for(start, digits, Random(seed))
        candidates = [q for q in tape if qualifies(tape, q, side, digits)]
        both = min((t for t in (phone, email) if t is not None), default=None)
        outcomes = {}
        for choice, arrival in (
            ("first", both),
            ("phone", phone),
            ("email", email),
            ("none", None),
        ):
            waits = [
                arrival + n * SECOND if arrival is not None else None for n in (60, 300, 900, 1800)
            ]
            outcomes[choice] = [decision(candidates, side, t, stop) for t in (start, *waits, seen)]
        plan = dict(
            side=side,
            limit="20.40",
            start=clock(start),
            stop=clock(stop),
            phone=clock(phone),
            email=clock(email),
            seen=clock(seen),
        )
        cases.append(dict(seed=seed, plan=plan, csv=encode(tape, digits), outcomes=outcomes))
    return cases


if __name__ == "__main__":
    print(json.dumps(scenarios(), ensure_ascii=False, separators=(",", ":")))
