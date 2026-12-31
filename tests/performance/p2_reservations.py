"""Offline acceptance for a bounded profile book, never a provider or application database."""

import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from multiprocessing import get_context
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier

from services.research.p2_reservations import Book, Reading, Step, Ticket
from services.research.policy import Quota
from tests.performance.p2_routing import alter, jobs, profiles

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/reservations.json"
ROSTER = tuple(Step(1, j.number, j.number, 1, 1, 1, j) for j in jobs())
NUMBERS = tuple(s.job.number for s in ROSTER)
POOL = profiles()
EXIT = 73


def need(ticket: Ticket | None) -> Ticket:
    if ticket is None:
        raise ValueError("本轮应已接收")
    return ticket


def sample(book: Book, label: str, now: int, order: tuple[int, ...]):
    meter = book.usage("openai", now)
    pending = {r.number for r in book.entries() if r.status == "reserved"}
    return dict(
        label=label,
        at=now,
        **asdict(meter),
        queued=[n for n in order if n in pending],
    )


def race(root: Path) -> dict:
    # Different *connections*, both reading the same external allowances. The
    # personal reserve and one external pending unit leave room for only one.
    limited = alter(POOL[0], weekly=Quota(11, 8, 1))
    sync = Barrier(2, timeout=15)

    def apply(k: int) -> int:
        with Book(root, ROSTER) as book:
            sync.wait()
            return len(book.reserve((k, k), (limited,), 100))

    with ThreadPoolExecutor(2) as threads:
        admitted = sum(threads.map(apply, (4, 5)))
    with Book(root, ROSTER) as book:
        e = book.entries()
        duplicate = book.reserve((4, 5), POOL, 100)
        meter = book.usage("openai", 100)
        if (admitted, len(duplicate), meter.held) != (1, 0, 2):
            raise ValueError("并发预留重复")
        return dict(
            requested=len(e),
            accepted=admitted,
            held=meter.held,
            refused=sum(t.reason == "cap" for t in e),
            repeated=len(duplicate),
        )


def shrink(root: Path) -> dict:
    with Book(root, ROSTER) as book:
        book.reserve(NUMBERS, POOL, 100)
        limited = alter(POOL[0], weekly=Quota(13, 8, 1))
        pool = (limited, *POOL[1:])
        if book.claim(1, pool, 101) is not None:
            raise ValueError("整理不得越过总监")
        a = need(book.claim(11, pool, 101))
        b = need(book.claim(4, pool, 101))
        return dict(
            weekly=13,
            personal=8,
            external=1,
            admitted=[a.number, b.number],
            released=sorted(r.number for r in book.entries() if r.status == "released"),
            held=book.usage("openai", 101).held,
        )


def interruption(root: Path) -> dict:
    events = []
    with Book(root, ROSTER) as book:
        route = {s.job.number for s in ROSTER if s.job.scope.provider == "openai"}
        order = tuple(n for n in book.reserve(NUMBERS, POOL, 100) if n in route)
        events.append(sample(book, "book", 100, order))
        director = need(book.claim(11, POOL, 101))
        b = need(book.claim(4, POOL, 101))
        if book.claim(5, POOL, 101) is not None:
            raise ValueError("超过并发")
        events.append(sample(book, "slots", 101, order))
        book.lost(b, 102)
        book.settle(Reading(director, 11, 1), 103)
        a = need(book.claim(5, POOL, 103))
        events.append(sample(book, "partial", 103, order))
    with Book(root, ROSTER) as book:
        book.recover(104)
        events.append(sample(book, "recover", 104, order))
        repeated = book.reserve(NUMBERS, POOL, 105)
        if repeated or any(book.claim(n, POOL, 105) is not None for n in NUMBERS):
            raise ValueError("重启重复预留")
        events.append(sample(book, "short", 120, order))
        book.settle(Reading(b, 4, 1), 121)
        if book.settle(Reading(b, 4, 1), 121):
            raise ValueError("重收已核过的回执")
        events.append(sample(book, "late", 121, order))
        book.stop(122)
    with Book(root, ROSTER) as book:
        book.settle(Reading(a, 5, 2), 123)
        events.append(sample(book, "stop", 123, order))
    return dict(events=events, replayed=len(repeated))


def independent(root: Path) -> dict:
    with Book(root, ROSTER) as book:
        book.reserve(NUMBERS, POOL, 100)
        director = need(book.claim(11, POOL, 101))
        b = need(book.claim(4, POOL, 101))
        book.stop(102, "openai")
        all_checks = []
        for i in (7, 8, 9, 10, 6):
            ticket = need(book.claim(i, POOL, 103))
            book.settle(Reading(ticket, i, 1), 104 if i == 6 else 103)
            all_checks.append(i)
        for t in [director, b]:
            book.settle(Reading(t, t.number, 1), 105)
        return dict(
            finished=all_checks,
            deepseek=book.usage("deepseek", 105).weekly_spent,
            qwen=book.usage("qwen", 105).weekly_spent,
            stopped=book.usage("openai", 105).frozen,
        )


def _abrupt(folder: Path, pipe) -> None:
    book = Book(folder, ROSTER)
    book.reserve((11, 4, 5), POOL, 100)
    ticket = need(book.claim(11, POOL, 101))
    pipe.send(ticket)
    pipe.close()
    os._exit(EXIT)  # Only this disposable test child. No connection cleanup.


def crash(folder: Path) -> dict:
    ctx = get_context("spawn")
    reader, sender = ctx.Pipe(duplex=False)
    process = ctx.Process(target=_abrupt, args=(folder, sender))
    process.start()
    sender.close()
    try:
        process.join(35)
        if process.exitcode != EXIT or not reader.poll(1):
            raise RuntimeError("演练子进程未在指定点退出")
        ticket = reader.recv()
    finally:
        reader.close()
        if process.is_alive():
            process.kill()
            process.join()
        process.close()
    with Book(folder, ROSTER) as book:
        book.recover(102)
        before = book.usage("openai", 102)
        released = sum(r.status == "released" for r in book.entries())
        replay = book.claim(11, POOL, 102)
        book.settle(Reading(ticket, 11, 1), 103)
        after = book.usage("openai", 103)
        return dict(
            held=before.held,
            unknown=before.unknown,
            released=released,
            retried=int(replay is not None),
            spent=after.weekly_spent,
            remaining=after.held,
        )


def exercise() -> dict:
    output = {}
    for test in (race, shrink, interruption, independent, crash):
        with TemporaryDirectory() as folder:
            output[test.__name__] = test(Path(folder))
    return dict(output, realRequests=0, paidFen=0, adopted=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    data = exercise()
    text = json.dumps(data, allow_nan=False, separators=(",", ":")) + "\n"
    if write:
        OUT.write_text(text)
    if text != OUT.read_text():
        raise SystemExit("重放结果与登记不一致")
    print(data["race"], data["shrink"], data["crash"])


if __name__ == "__main__":
    main()
