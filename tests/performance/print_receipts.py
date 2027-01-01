"""Check ledger records against a second-by-second reference for both synthetic sides."""

from collections import Counter
from datetime import timedelta
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_queue import CHANNELS, Message, Queue
from services.simulation.p2_month import ORDERS, Ledger

# Empty proof is either acceptance only or an explicit terminal failure.
type State = tuple[int, int] | str
STATES: tuple[State, ...] = (
    "accepted",
    "failed",
    (10, 10),
    (10, 74),
    (10, 75),
    (10, 76),
    (13, 40),
    (15, 40),
    (40, 41),
)
WAITS = (0, 1, 5, 15, 30)


def submit(queue: Queue, event: Message, pair: tuple[State, State]) -> None:
    if not queue.publish(event, event.start):
        raise AssertionError("未能登记原始事件")
    proofs = []
    for route, item in zip(CHANNELS, pair, strict=True):
        ticket = queue.handoff(event, route, event.start + timedelta(seconds=1))
        if ticket is None:
            raise AssertionError("未能交接")
        if item == "failed":
            queue.record(ticket, "failed", event.start + timedelta(seconds=1))
        else:
            queue.record(ticket, "accepted", event.start + timedelta(seconds=1))
            if isinstance(item, tuple):
                proofs.append((item[1], item[0], ticket))
    for known, received, ticket in sorted(proofs, key=lambda row: row[0]):
        queue.record(
            ticket,
            "confirmed",
            event.start + timedelta(seconds=known),
            delivered=event.start + timedelta(seconds=received),
        )


def checkpoint(root: Path, day: int, pair: tuple[State, State]) -> tuple[dict, dict]:
    with Queue(root) as queue, Ledger(root) as book:
        for route in CHANNELS:
            queue.follow(route, True, ORDERS[9].start - timedelta(minutes=1))
        for index in range(1, 9):
            book.step(index, "mark", queue)
        if day == 10:
            submit(queue, ORDERS[9], ((10, 10), (10, 10)))
            for stage in ("print", "release", "mark"):
                book.step(9, stage, queue)
        submit(queue, ORDERS[day], pair)
        tick = book.step(day, "print", queue)
    with Queue(root) as queue, Ledger(root) as book:
        if book.step(day, "print", queue) != tick:
            raise AssertionError("重启改变了已结算的时点")
        end = book.step(day, "release", queue)
        if book.step(day, "release", queue) != end:
            raise AssertionError("重复解冻改变了时点")
        return tick, end


def expected(day: int, pair: tuple[State, State], wait: int) -> tuple[dict, dict]:
    # Scan individual seconds. Do not call a scheduler or the trading engine.
    info = [r for r in pair if isinstance(r, tuple) and r[1] <= 75]
    ready = 0 if not wait else None
    if wait and info:
        ready = next(
            sec
            for sec in range(60 * wait, 60 * wait + 76)
            if any(sec - delivered >= wait * 60 and sec >= seen for delivered, seen in info)
        )
    buying = day == 9
    carried = 1000 if day == 10 and wait <= 1 else 0
    eligible = ready is not None and ready < 1500 and (buying or carried > 0)
    hit = eligible and ready is not None and ready < 75
    filled = (1000 if buying else 400) if hit else 0
    cost = (510 if buying else 714) if hit else 0
    left = 1000 - filled if eligible else 0
    held = left if ready is not None and ready <= 75 else 0
    opening = 8999490 if carried else 10000000
    fields = dict(
        minutes=wait,
        startSeconds=ready,
        filled=filled,
        costFen=cost,
        shares=carried + (filled if buying else -filled),
        sellable=0 if buying else carried - filled,
        cashFen=opening + filled * (-1000 if buying else 1050) - cost,
    )
    return (
        dict(
            fields,
            frozenFen=1000510 if held and buying else 0,
            frozenShares=0 if buying else held,
            remaining=held,
        ),
        dict(fields, frozenFen=0, frozenShares=0, remaining=0, cancelled=left),
    )


def audit() -> Counter[str]:
    counts: Counter[str] = Counter()
    for day, phone, email in product((9, 10), STATES, STATES):
        pair = phone, email
        with TemporaryDirectory() as folder:
            tick, end = checkpoint(Path(folder), day, pair)
        base = "buy" if day == 9 else "sell"
        for wait, a, b in zip(WAITS, tick["accounts"], end["accounts"], strict=True):
            counts["cases"] += 1
            point, release = expected(day, pair, wait)
            diff = {
                name
                for expected_row, actual in ((point, a), (release, b))
                for name, value in expected_row.items()
                if actual[name] != value
            }
            if diff:
                counts[base + "_different"] += 1
                if "filled" in diff:
                    counts[base + "_wrong_fill"] += 1
                if "startSeconds" not in diff:
                    counts[base + "_other"] += 1
    return counts


if __name__ == "__main__":
    print(dict(audit()))
