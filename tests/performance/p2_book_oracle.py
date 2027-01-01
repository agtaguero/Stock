"""Independent order-book reference for deterministic, fictional timing cases.

This small O(n²) implementation judges each quote against every row that was
available earlier. No application imports, personal files, accounts or network.
"""

import csv
import io
import json
import sys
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


def observed_cases() -> list[dict]:
    # Offsets in seconds. Search for the first second at which at least one
    # channel satisfies *both* tests. No combined client timing functions.
    confirmations = (
        (None, None),
        (10, None),
        (None, 40),
        (120, 41),
        (100, 100),
        (1499, 1500),
        (1500, 1501),
        (1501, 50),
    )
    choices = ("first", "phone", "email", "none")
    stamps = (0, 40, 41, 70, 99, 100, 120, 1499, 1500, None)
    output = []
    for seed, (side, digits, (p, e)) in enumerate(
        product(("buy", "sell"), (0, 3, 6), confirmations), BASE_SEED + 1000
    ):
        base = 34200 * SECOND
        tape = tape_for(base, digits, Random(seed))
        candidates = [q for q in tape if qualifies(tape, q, side, digits)]
        views = []
        for cut in stamps:
            now = 52199 if cut is None else cut
            ready = [q for q in candidates if q.ready <= base + now * SECOND]
            outcomes = {}
            for choice in choices:
                available = [
                    (name, sent, proof)
                    for name, key, sent, proof in (
                        ("手机", "phone", 10, p),
                        ("邮件", "email", 40, e),
                    )
                    if choice in ("first", key)
                    and proof is not None
                    and proof <= now
                    and proof < 1500
                ]
                gates: list[tuple[int | None, str | None]] = [(0, None)]
                for wait in (60, 300, 900, 1800):
                    gate = None
                    via = None
                    if available:
                        for second in range(wait, wait + 1501):
                            met = [
                                name
                                for name, sent, proof in available
                                if second - sent >= wait and second >= proof
                            ]
                            if met:
                                gate = second
                                via = "双路同刻" if len(met) == 2 else met[0]
                                break
                    gates.append((gate, via))
                if now >= 70:
                    gates.append((70, None))
                rows = []
                for offset, via in gates:
                    at = None if offset is None else base + offset * SECOND
                    row = decision(ready, side, at, base + 1500 * SECOND)
                    if now < 1500 and offset is not None:
                        if offset >= 1500:
                            row[0] = "等完将失效"
                        elif offset > now:
                            row[0] = "等待中"
                        elif row[0] == "无合格报价":
                            row[0] = "尚无合格报价"
                    rows.append([*row, via])
                outcomes[choice] = rows
            views.append(
                dict(asOf=clock(None if cut is None else base + cut * SECOND), outcomes=outcomes)
            )
        output.append(
            dict(
                seed=seed,
                side=side,
                csv=encode(tape, digits),
                phone=clock(None if p is None else base + p * SECOND),
                email=clock(None if e is None else base + e * SECOND),
                views=views,
            )
        )
    return output


def clock_cases() -> list[dict]:
    """Enumerate actual phone/email delivery pairs, never interval endpoints."""
    # Phone proof, email proof, as-of, phone deviation and email deviation.
    settings = (
        (None, None, None, 60, 60),
        (120, 41, 40, 1, 1),
        (120, 41, 41, 1, 1),
        (120, 41, 100, 1, 5),
        (120, 41, None, 1, 1),
        (100, 100, 100, 0, 0),
        (10, 40, 70, 5, 30),
        (15, 50, None, 5, 30),
        (99, 101, 100, 30, 30),
        (120, 140, None, 60, 60),
        (1499, 1500, 1500, 30, 1),
        (1500, 1499, None, 0, 5),
    )
    output = []
    for seed, (side, digits, start, (p, e, cut, dp, de)) in enumerate(
        product(("buy", "sell"), (0, 3, 6), (34200, 40500, 46800, 53400), settings),
        BASE_SEED + 2000,
    ):
        end = min(1500, 54000 - start)
        now = cut if cut is not None else 86399 - start
        base = start * SECOND
        stop = (start + end) * SECOND
        tape = tape_for(base, digits, Random(seed))
        candidates = [
            q for q in tape if q.ready <= base + now * SECOND and qualifies(tape, q, side, digits)
        ]

        def stamp(value: int | None, origin: int = start) -> str:
            return "" if value is None else clock((origin + value) * SECOND)

        plan = dict(
            side=side,
            start=stamp(0),
            stop=stamp(end),
            limit="20.40",
            phone=stamp(10),
            email=stamp(40),
            seen=stamp(60),
            proof=dict(phone=stamp(p), email=stamp(e), asOf=stamp(cut)),
        )
        results = {}
        for choice in ("first", "phone", "email", "none"):
            phone = (
                [None]
                if choice not in ("first", "phone") or p is None or p > now or p >= end
                else [t for t in range(10 - dp, 11 + dp) if 0 <= t <= p]
            )
            email = (
                [None]
                if choice not in ("first", "email") or e is None or e > now or e >= end
                else [t for t in range(40 - de, 41 + de) if 0 <= t <= e]
            )
            waits = []
            for delay in (60, 300, 900, 1800):
                starts: set[int] = set()
                routes: set[str] = set()
                for ph, em in product(phone, email):
                    if ph is None and em is None:
                        continue
                    h = 86400 if ph is None or p is None else max(ph + delay, p)
                    m = 86400 if em is None or e is None else max(em + delay, e)
                    routes.add("双路同刻" if m == h else "手机" if h < m else "邮件")
                    starts.add(min(h, m))
                spans: list[list] = []
                for n in sorted(starts):
                    instant = (start + n) * SECOND
                    state, _, price, event, ready = decision(candidates, side, instant, stop)
                    if n >= end and now < end:
                        state = "等完将失效"
                    elif n < end and n > now:
                        state = "等待中"
                    elif state == "无合格报价" and now < end:
                        state = "尚无合格报价"
                    record = [state, price, event, ready]
                    if spans and spans[-1][1] + SECOND == instant and spans[-1][2:] == record:
                        spans[-1][1] = instant
                    else:
                        spans.append([instant, instant, *record])
                waits.append([sorted(routes), spans])
            results[choice] = waits
        output.append(
            dict(
                seed=seed,
                plan=plan,
                limits=dict(phone=dp, email=de),
                csv=encode(tape, digits),
                outcomes=results,
            )
        )
    return output


if __name__ == "__main__":
    suite = {"--proof": observed_cases, "--clock": clock_cases}.get(
        sys.argv[1] if len(sys.argv) == 2 else "", scenarios
    )
    print(json.dumps(suite(), ensure_ascii=False, separators=(",", ":")))
