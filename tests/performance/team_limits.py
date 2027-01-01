"""Rehearse 2.6 with three synthetic routes and one SQLite day. No network or customer data."""

import argparse
import json
import os
from collections import Counter
from dataclasses import replace
from itertools import product
from multiprocessing import get_context
from pathlib import Path
from tempfile import TemporaryDirectory

from services.research.p2_reservations import PROVIDERS, Reading, Ticket
from services.research.p2_team_limits import TeamBook
from services.research.policy import Quota
from tests.performance.p2_reservations import POOL, ROSTER, need
from tests.performance.p2_routing import alter

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/team-limits.json"
GRANTS = (0, 1, 9, 10, 11, 35)
DAILY = tuple(
    replace(s, job=replace(s.job, controlled=s.job.role in ("A", "B", "C")))
    for s in ROSTER
    if s.job.number in (2, 4, 5, 6, 10, 11)
) + tuple(replace(ROSTER[0], topic=n, job=replace(ROSTER[0].job, number=n)) for n in range(21, 33))
SUBMIT = (32, 2, 5, 6, 4, 10, *range(31, 20, -1), 10, 11, 21)
PATHS = PROVIDERS


def limits(short: int, week: int):
    primary = alter(POOL[0], short=Quota(short + 4, 3, 1), weekly=Quota(week + 9, 8, 1))
    return primary, *POOL[1:]


def result(folder: Path, grant: int, short: int, week: int) -> dict:
    profiles = limits(short, week)
    with TeamBook(folder, DAILY) as book:
        if grant:
            book.grant_e(grant, 100)
        admitted = list(book.reserve(SUBMIT, profiles, 101))
        snapshot = book.balance(101)
        pending = [book.usage(provider, 101).held for provider in PATHS]
        entries = book.entries()
        if len(entries) != 18 or snapshot.occupied or any(x.actual is not None for x in entries):
            raise ValueError("预约清单不完整或已有交接")
        reasons = Counter(r.reason for r in entries if r.status == "refused")
        if book.reserve(SUBMIT[::-1], limits(20, 20), 102) or book.entries() != entries:
            raise ValueError("重复任务修改预留")
        return dict(
            winners=admitted,
            free=snapshot.unallocated,
            available=[a.available for a in snapshot.accounts],
            pending=pending,
            refusals=dict(sorted(reasons.items())),
        )


def reference(grant: int, capacity: int) -> dict:
    # Closed form, without reading the actual queue, its priorities or its allowances.
    # Four equal-size OpenAI tasks, plus one dedicated counter and C on separate paths.
    n = min(4, capacity // 2)
    extra = min(12, grant, capacity - n * 2)
    general = [11, 4, 5, 2][:n]
    winners = [*general[:1], 10, *general[1:3], 6, *general[3:], *range(21, 21 + extra)]
    blocked = 12 - extra
    day = blocked if extra == grant else 0
    denied = 4 - n + blocked - day
    refusals = {}
    if denied:
        refusals["cap"] = denied
    if day:
        refusals["day_limit" if grant else "day_unassigned"] = day
    return dict(
        winners=winners,
        free=35 - grant,
        available=[
            10 - int(n > 0),
            15 - int(n > 2),
            15 - int(n > 1),
            14,
            9 - int(n > 3),
            grant - extra,
        ],
        pending=[n * 2 + extra, 2, 1],
        refusals=refusals,
    )


def trial() -> dict:
    grouped: dict[tuple[int, int], dict] = {}
    count = 0
    totals = Counter()
    for g, s, w in product(GRANTS, range(21), range(21)):
        cap = min(s, w)
        with TemporaryDirectory() as work:
            observed = result(Path(work), g, s, w)
        expected = reference(g, cap)
        if observed != expected or grouped.setdefault((g, cap), observed) != observed:
            raise ValueError((g, s, w, observed, expected))
        totals.update(observed["refusals"])
        totals["admitted"] += len(observed["winners"])
        count += 1
    return dict(
        cases=count,
        totals=dict(sorted(totals.items())),
        byLimit=[dict(grant=g, capacity=k, **v) for (g, k), v in grouped.items()],
    )


def _sample(book: TeamBook, now: int, step: str) -> dict:
    view = book.balance(now)
    rows = book.entries()
    meters = [book.usage(p, now) for p in PATHS]
    if view.occupied != sum(m.slots for m in meters):
        raise ValueError("通道与机构占用不符")
    return dict(
        step=step,
        slots=view.occupied,
        queued=sum(a.queued for a in view.accounts),
        sending=[r.number for r in rows if r.status == "sent"],
        unknown=[r.number for r in rows if r.status == "unknown"],
        settled=[r.number for r in rows if r.status == "settled"],
        pending=[m.held for m in meters],
        spent=[m.weekly_spent for m in meters],
        available=[a.available for a in view.accounts],
    )


def _hand_off(folder: Path, writer) -> None:
    book = TeamBook(folder, DAILY)
    ticket = need(book.claim(10, limits(20, 20), 105))
    writer.send(ticket)
    writer.close()
    os._exit(76)  # Disposable child after the committed test handoff. No teardown.


def _child(folder: Path) -> Ticket:
    ctx = get_context("spawn")
    reader, writer = ctx.Pipe(duplex=False)
    child = ctx.Process(target=_hand_off, args=(folder, writer))
    child.start()
    writer.close()
    try:
        child.join(30)
        if child.exitcode != 76 or not reader.poll(1):
            raise RuntimeError("子进程未按预期退出")
        return reader.recv()
    finally:
        reader.close()
        if child.is_alive():
            child.kill()
            child.join()
        child.close()


def timeline() -> list[dict]:
    pool = limits(20, 20)
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        with TeamBook(root, DAILY) as book:
            book.grant_e(10, 100)
            book.reserve(SUBMIT, pool, 101)
            steps = [_sample(book, 101, "reserved")]
            manager = need(book.claim(11, pool, 102))
            c = need(book.claim(6, pool, 102))
            if book.claim(10, pool, 102) is not None:
                raise ValueError("越过全局名额")
            steps.append(_sample(book, 102, "waiting"))
            if not book.lost(manager, 103) or book.claim(10, pool, 103) is not None:
                raise ValueError("未证实结清就释放名额")
            steps.append(_sample(book, 103, "lost"))
            book.settle(Reading(c, 1, 0), 104)
            steps.append(_sample(book, 104, "meter"))
            counter = _child(root)
            steps.append(_sample(book, 105, "child"))
        with TeamBook(root, DAILY) as book:
            book.recover(106)
            if book.reserve(SUBMIT, pool, 106) or book.claim(10, pool, 106) is not None:
                raise ValueError("重开后重复交接")
            steps.append(_sample(book, 106, "recovery"))
            book.settle(Reading(counter, 2, 1), 107)
            if book.settle(Reading(counter, 2, 1), 107):
                raise ValueError("计量重复")
            steps.append(_sample(book, 107, "counter"))
            book.settle(Reading(manager, 3, 1), 108)
            steps.append(_sample(book, 108, "late"))
            return steps


def serialized(records: dict) -> str:
    # One record per line, so an individual discrepancy stays easy to review.
    per_limit = records["byLimit"]
    text = json.dumps({k: v for k, v in records.items() if k != "byLimit"}, indent=2)
    rows = ",\n".join("    " + json.dumps(row, separators=(",", ":")) for row in per_limit)
    return text[:-2] + ',\n  "byLimit": [\n' + rows + "\n  ]\n}\n"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    args = cli.parse_args()
    all_steps = timeline()
    report = trial()
    raw = serialized(dict(timeline=all_steps, **report))
    if args.write:
        OUT.write_text(raw)
    if OUT.read_text() != raw:
        raise ValueError("团队次数复核与存档不符")
    print(report["cases"], report["totals"], [s["slots"] for s in all_steps])


if __name__ == "__main__":
    main()
