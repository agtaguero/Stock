"""Two independent windows, fixed synthetic cloud roster and disposable SQLite stores."""

import argparse
import json
from collections import Counter
from dataclasses import replace
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from services.research.p2_reservations import Book, Step
from services.research.p2_routing import Profile
from services.research.policy import Quota
from tests.performance.p2_reservations import POOL, ROSTER
from tests.performance.p2_routing import alter

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/cloud-priority.json"
FIRST = (1, 2, 3, 4, 12)
ALLOW = ((), (1,), (1, 2), (1, 2, 12))
UNITS = {1: 1, 2: 2, 3: 1, 4: 2, 12: 1, 11: 2, 13: 1}
BASE = POOL[0]


def roster(flexible: tuple[int, ...]) -> tuple[Step, ...]:
    initial = {s.job.number: s for s in ROSTER}
    initial[3] = replace(initial[3], job=replace(initial[3].job, controlled=True))
    initial[12] = replace(
        initial[1],
        term=12,
        topic=12,
        job=replace(initial[1].job, number=12, role="extract", due=512),
    )
    initial[13] = replace(
        initial[11],
        term=13,
        topic=13,
        job=replace(initial[11].job, number=13, role="risk-review", due=513, units=1),
    )
    return tuple(replace(s, deferrable=n in flexible) for n, s in initial.items())


def limits(short: int, week: int) -> Profile:
    active = alter(BASE, short=Quota(short + 4, 3, 1), weekly=Quota(week + 9, 8, 1))
    ordinary, risk = active.checks
    return replace(active, checks=(ordinary, replace(risk, roles=risk.roles | {"risk-review"})))


def decision(folder: Path, flexible: tuple[int, ...], short: int, week: int) -> dict:
    steps = roster(flexible)
    with Book(folder, steps) as b:
        if set(b.reserve(FIRST, (BASE,), 100)) != set(FIRST):
            raise AssertionError("首批不符")
    with Book(folder, steps) as b:
        profile = limits(short, week)
        new = b.reserve((13, 11, 13), (profile,), 101)
        pending = b.usage("openai", 101)
        records = b.entries()
        if b.reserve(FIRST + (11, 13), (BASE,), 102) or b.entries() != records:
            raise AssertionError("重复登记改变结果")
        targets = {
            e.number: int(e.reason.removeprefix("priority_"))
            for e in records
            if e.status == "released"
        }
        freed = [[n, targets[n]] for n in flexible if n in targets]
        if len(freed) != len(targets) or pending.slots or pending.sent or pending.unknown:
            raise AssertionError("只能释放已登记的可选预留")
        return dict(admitted=list(new), released=freed, held=pending.waiting)


def reference(flexible: tuple[int, ...], short: int, week: int) -> dict:
    # Try each complete prefix. Count both personal protections and outside holds
    # from the raw balances and retain the first prefix fitting BOTH windows.
    kept = set(FIRST)
    incoming = []
    released = []
    for step in (11, 13):
        options = [v for v in flexible if v in kept]
        for size in range(len(options) + 1):
            cut = options[:size]
            remaining = (kept - set(cut)) | {step}
            cost = sum(UNITS[v] for v in remaining)
            if 3 + 1 + cost <= short + 4 and 8 + 1 + cost <= week + 9:
                incoming.append(step)
                released.extend([[v, step] for v in cut])
                kept = remaining
                break
    return dict(admitted=incoming, released=released, held=sum(UNITS[v] for v in kept))


def exercise() -> dict:
    outcomes = []
    counts: Counter[str] = Counter()
    for options in ALLOW:
        examples: dict[int, dict] = {}
        for short, week in product(range(13), repeat=2):
            with TemporaryDirectory() as folder:
                observed = decision(Path(folder), options, short, week)
            if observed != reference(options, short, week):
                raise AssertionError((options, short, week, observed))
            cap = min(short, week)
            if examples.setdefault(cap, observed) != observed:
                raise AssertionError("短期或周限制分组不一致")
            counts["cases"] += 1
            counts[
                "both"
                if len(observed["admitted"]) == 2
                else "director"
                if 11 in observed["admitted"]
                else "risk"
                if 13 in observed["admitted"]
                else "neither"
            ] += 1
            counts["changed"] += int(bool(observed["released"]))
        outcomes.append(dict(optional=list(options), caps=[examples[c] for c in range(13)]))
    return dict(
        version="CLOUD-PRIORITY/1",
        summary=dict(counts),
        groups=outcomes,
        liveRequests=0,
        paidFen=0,
        orders=0,
    )


def render() -> str:
    return json.dumps(exercise(), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    result = render()
    if args.write:
        OUT.write_text(result, encoding="utf-8")
    elif OUT.read_text(encoding="utf-8") != result:
        raise SystemExit("额度试算未能复现")
    print(json.loads(result)["summary"])
