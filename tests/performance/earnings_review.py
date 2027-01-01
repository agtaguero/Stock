"""Replay two staged disclosures with three synthetic messages and independent meters."""

import argparse
import json
from collections import Counter
from datetime import timedelta
from fractions import Fraction
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from services.market.fundamentals import lookup
from services.research.evidence import read_feed
from services.research.p2_earnings import as_of
from services.research.p2_earnings_review import ROLES, SAMPLE, EarningsReview, Grants
from services.research.p2_reconcile import Permission
from services.research.p2_reservations import Reading
from services.research.p2_review_book import Question
from services.research.pilot_teams import Seat
from tests.performance.p2_benchmark import answer_stream
from tests.performance.p2_reconcile import control
from tests.performance.p2_routing import approved

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/earnings-review.json"
MANAGER = Seat("A", "A-1", "openai")
TIMES = (140, 158, 159, None)
type Time = int | None
type Schedule = tuple[Time, Time, Time, Time]


def grant(n: int) -> Permission:
    p, role = ROLES[n]
    return Permission(approved(control(p).profile.directory, (role,)), (SAMPLE,))


GRANTS: Grants = grant(0), grant(1), grant(2)


def original_catalogue() -> tuple[int, int]:
    # P0 has local_display and local_calculation only. Do not build any model body.
    records = tuple(d.report for d in read_feed())
    at = max(r.timing.available_at for r in records)
    before = lookup(records, at - timedelta(microseconds=1))
    after = lookup(records, at)
    if (
        before is None
        or after is None
        or before.revision != 1
        or after.revision != 2
        or before.value_fen is None
        or after.value_fen is None
    ):
        raise ValueError("本机资料未核实")
    return before.value_fen, after.value_fen


def request(q: Question) -> dict:
    body = json.loads(q.body)
    return json.loads(body.get("input", body.get("messages"))[0]["content"])


def proposal(q: Question) -> dict:
    data = request(q)
    # Independent column view, not the program's quarter() implementation.
    periods = data["periods"]
    groups = {
        name: {day: data["values"][4 * i + j] for i, day in enumerate(periods)}
        for j, name in enumerate(data["fields"])
    }

    def delta(name: str) -> int:
        column = groups[name]
        return column["2026-09-30"] - column["2026-06-30"]

    rev, profit, regular, cash = map(delta, ("revenue", "profit", "recurring", "cash"))
    over = 10 * (cash - Fraction(rev, 10))
    left = 5 * (Fraction(profit, 5) - (profit - regular))
    if over.denominator != 1 or left.denominator != 1:
        raise ValueError("单位")
    keys = ("task", "edition", "refs")
    result = {k: data[k] for k in keys}
    if q.ticket.scope.provider == "openai":
        result.update(values=[rev, cash], bound=int(over))
    elif q.ticket.scope.provider == "deepseek":
        result.update(values=[profit, regular], bound=int(left))
    else:
        result.update(values=[rev, profit, regular, cash], bound=[int(over), int(left)])
    return result


def answer(q: Question, data: dict | None = None, fault: str = "") -> bytes:
    body = json.dumps(proposal(q) if data is None else data, separators=(",", ":"))
    return answer_stream(q.ticket.scope.provider, body, fault)


def reading(q: Question) -> Reading:
    return Reading(q.ticket, 200 + q.ticket.number, 1)


def begin(run: EarningsReview, n: int, at: int) -> Question:
    item = run.handoff(n, GRANTS, at)
    if not item:
        raise ValueError(f"未交接 {n}")
    return item


def settle(run: EarningsReview, q: Question, at: int) -> None:
    result = run.receive(q.ticket, (answer(q),), at)
    receipt = run.meter(reading(q), at)
    if result != "recorded" or receipt != "recorded" or not run.seal(q.ticket, GRANTS, at):
        raise ValueError("未封存")


def opening(run: EarningsReview) -> None:
    if not run.open_experiment(100) or run.open_experiment(100):
        raise ValueError("B 原版漏记或重复")
    settle(run, begin(run, 3, 101), 102)
    first, second = begin(run, 1, 103), begin(run, 2, 103)
    settle(run, first, 104)
    settle(run, second, 104)
    if (
        not run.sign(MANAGER, 1, GRANTS, 105)
        or run.open_experiment(120)
        or run.handoff(4, GRANTS, 127)
    ):
        raise ValueError("原版签署或更正期间行为有误")
    if not run.open_experiment(128):
        raise ValueError("B 缺更正样本")
    settle(run, begin(run, 6, 129), 130)


def exercise(root: Path, times: Schedule) -> tuple[str, int | None]:
    with EarningsReview(root, MANAGER) as run:
        opening(run)
        pair = (begin(run, 4, 131), begin(run, 5, 131))
        for at in (140, 158, 159):
            for i, q in enumerate(pair):
                response_at, usage_at = times[i * 2 : i * 2 + 2]
                if response_at == at and run.receive(q.ticket, (answer(q),), at) != "recorded":
                    raise ValueError("预期一次完整答卷")
                if usage_at == at and run.meter(reading(q), at) != "recorded":
                    raise ValueError("预期一份计量")
                if at in (response_at, usage_at):
                    sealed = run.seal(q.ticket, GRANTS, at)
                    if sealed != (
                        None not in (response_at, usage_at)
                        and max(response_at or 0, usage_at or 0) == at
                    ):
                        raise ValueError("封存早于证据")
            if run.sign(MANAGER, 2, GRANTS, at):
                raise ValueError("提前签署")
            if at != 159:
                # After the first successful signature, later calls must do nothing.
                run.sign(MANAGER, 2, GRANTS, at + 1)
        if run.sign(MANAGER, 2, GRANTS, 160):
            raise ValueError("截止仍能签署")
        state = run.assess(GRANTS, 160)
        when = dict(state.signatures).get(2)
        result = (
            "signed" if when is not None else "missing" if None in state.sealed[3:5] else "late"
        )
        latest = max(t or 0 for t in times)
        reference = "missing" if None in times else "late" if latest + 1 >= 160 else "signed"
        expected = latest + 1 if reference == "signed" else None
        a, d = state.accounts
        if (
            reference != result
            or when != expected
            or state.signatures[0] != (1, 105)
            or state.experiments != ((1, 100), (2, 128))
            or state.adopted != ("reject" if expected else None)
            or not state.reproduced
            or a.settled != 2 + sum(t is not None for t in times[1::2])
            or d.settled != 2
            or a.sending + a.settled != 4
        ):
            raise ValueError(f"到达顺序复算不一致 {times}")
        if run.assess(GRANTS, 180).adopted is not None:
            raise ValueError("撤回后仍采用")
        return result, when


def render() -> str:
    if original_catalogue() != (22_150_000_000, 18_500_000_000):
        raise ValueError("原始披露错误")
    totals: Counter[str] = Counter()
    stamps: Counter[int] = Counter()
    grid = []
    with TemporaryDirectory() as tmp:
        for i, ts in enumerate(product(TIMES, repeat=4)):
            root = Path(tmp) / str(i)
            root.mkdir(mode=0o700)
            outcome, when = exercise(root, (ts[0], ts[1], ts[2], ts[3]))
            totals[outcome] += 1
            if when is not None:
                stamps[when] += 1
            grid.append({"signed": "S", "late": "L", "missing": "M"}[outcome])
    editions = []
    for t in (100, 128):
        c = as_of(t).snapshot
        if c is None:
            raise ValueError("快照无效")
        q = c.quarter()
        denominator = Fraction(q.profit - q.recurring, q.profit)
        state = (
            "keep"
            if Fraction(q.cash, q.revenue) >= Fraction(1, 10) and denominator <= Fraction(1, 5)
            else "reject"
        )
        if q.verdict != state:
            raise ValueError("独立分数核对不一致")
        editions.append(
            dict(
                edition=c.version,
                at=t,
                refs=c.refs,
                values=c.totals(),
                quarter=[q.revenue, q.profit, q.recurring, q.cash],
                verdict=state,
                cashMargin=str(Fraction(q.cash, q.revenue)),
                difference=str(denominator),
            )
        )
    report = dict(
        schema=1,
        mode="offline-only",
        times=TIMES,
        editions=editions,
        totals=dict(totals),
        signatures=dict(stamps),
        rows=["".join(grid[i : i + 16]) for i in range(0, len(grid), 16)],
    )
    return json.dumps(report, indent=2, ensure_ascii=False) + "\n"


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--write", action="store_true")
    args = p.parse_args()
    report = render()
    if args.write:
        OUT.write_text(report, encoding="utf-8")
    if OUT.read_text(encoding="utf-8") != report:
        raise ValueError("封存结果不同")
    print("演练核对通过", json.loads(report)["totals"])


if __name__ == "__main__":
    main()
