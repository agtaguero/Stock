"""Independent scorer for the D20 archive. No inference about actual service charges."""

from dataclasses import dataclass
from datetime import timedelta
from math import comb
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.research.p2_benchmark import FEES, PROVIDERS, Delivery, Task
from services.research.p2_pairing import Exposure, announcement, opening

type Scenario = Literal["baseline", "exposed", "second", "disjoint"]
SCENARIOS: tuple[Scenario, ...] = ("baseline", "exposed", "second", "disjoint")
STOPS = (0, 5, 10, 15, 20)


@dataclass(frozen=True, slots=True)
class Cell:
    state: str
    seconds: int | None = None
    answer: int | None = None
    tokens: int | None = None
    cause: str = ""
    copies: int = 0
    observed: tuple[int, ...] = ()

    def correct(self, number: int) -> bool:
        income, expense = announcement(number)
        return self.answer == income - expense


def _cell(task: Task, rows: list[Delivery], exposure: tuple[Exposure, ...]) -> Cell:
    if not rows:
        return Cell("absent")
    # Group using exact transcript bytes inside this registered attempt only.
    unique: dict[bytes, Delivery] = {}
    for row in sorted(rows, key=lambda r: (r.seconds, r.transcript)):
        unique.setdefault(row.transcript, row)
    first = next(iter(unique.values()))
    copies = len(rows) - len(unique)
    if len(unique) > 1:
        seen = tuple(x for r in unique.values() if (x := r.inspect().tokens) is not None)
        return Cell("conflict", first.seconds, copies=copies, observed=seen)
    receipt = first.inspect()
    state = receipt.state if receipt.state != "ok" else "timely" if first.seconds < 60 else "late"
    start = opening(task.number)
    affected = sorted(
        {
            e.cause
            for e in exposure
            if task.provider == e.recipient
            and e.start <= start + timedelta(seconds=first.seconds)
            and e.end > start
        }
    )
    return Cell(state, first.seconds, receipt.answer, receipt.tokens, "+".join(affected), copies)


def snapshot(
    archive: tuple[Delivery, ...],
    minutes: int,
    scenario: Scenario,
    exposure: tuple[Exposure, ...] = (),
) -> dict[Task, Cell]:
    """The due set is independent of which responses happened to arrive."""
    if type(minutes) is not int or minutes not in STOPS or scenario not in SCENARIOS:
        raise ValueError("不在登记的观察点内")
    if len(archive) > 256 or (exposure and scenario != "exposed"):
        raise ValueError("回执或干预场景超出登记")
    all_rows: dict[Task, list[Delivery]] = {
        Task(p, i): [] for p in PROVIDERS for i in range(1, minutes + 1)
    }
    if scenario == "second" and minutes >= 2:
        all_rows[Task("openai", 2, "reviewer")] = []
    for row in archive:
        k = row.task
        if k not in all_rows or row.arrived > minutes * 60:
            continue
        if scenario == "disjoint" and (
            (k.provider == "openai" and k.number > 10)
            or (k.provider == "deepseek" and k.number <= 10)
        ):
            continue
        all_rows[k].append(row)
    return {k: _cell(k, rows, exposure) for k, rows in all_rows.items()}


def _side(cells: dict[Task, Cell], p: CloudProvider, pool: set[int]) -> dict[str, int]:
    primary = {t.number: c for t, c in cells.items() if t.provider == p and t.role == "lead"}
    billed = [c for t, c in cells.items() if t.provider == p]
    valid = sum(c.state == "timely" for c in primary.values())
    absent = sum(c.state == "absent" for c in primary.values())
    late = sum(c.state == "late" for c in primary.values())
    known = [c.tokens for c in billed if c.tokens is not None]
    return {
        "timely": valid,
        "late": late,
        "absent": absent,
        "invalid": len(primary) - valid - absent - late,
        "affected": sum(bool(c.cause) for c in primary.values()),
        "correct": sum(primary[i].correct(i) for i in pool),
        "usable": sum(
            c.state == "timely" and not c.cause and c.correct(i) for i, c in primary.items()
        ),
        "wrong": sum(c.answer is not None and not c.correct(i) for i, c in primary.items()),
        "tokens": sum(known),
        "fees": len(known) * FEES[p],
        "unknown": len(billed) - len(known),
        "copies": sum(c.copies for c in billed),
    }


def compare(cells: dict[Task, Cell], a: CloudProvider, b: CloudProvider) -> dict:
    if a not in PROVIDERS or b not in PROVIDERS or a == b:
        raise ValueError("请选择两个不同的登记通道")

    def timely(p: CloudProvider) -> set[int]:
        return {
            k.number
            for k, c in cells.items()
            if k.role == "lead" and k.provider == p and c.state == "timely"
        }

    common = timely(a) & timely(b)
    pool = {n for n in common if not cells[Task(a, n)].cause and not cells[Task(b, n)].cause}
    wins = [0, 0, 0, 0]
    for n in pool:
        left = cells[Task(a, n)].correct(n)
        right = cells[Task(b, n)].correct(n)
        wins[2 * int(not left) + int(not right)] += 1
    different = wins[1] + wins[2]
    tail = None
    if different:
        space = 2**different
        extreme = 2 * sum(comb(different, i) for i in range(min(wins[1:3]) + 1))
        tail = [min(space, extreme), space]
    return {
        "common": len(pool),
        "excluded": len(common - pool),
        "outcomes": wins,
        "tail": tail,
        "review": len(pool) >= 17 and different >= 8,
        "left": _side(cells, a, pool),
        "right": _side(cells, b, pool),
    }
