"""AI11: replay two close-time cutoffs against independent fictional targets."""

import argparse
import json
from dataclasses import asdict, dataclass, replace
from datetime import datetime, timedelta
from pathlib import Path

from services.research.p2_committee import clock
from services.research.p2_director import (
    Appointment,
    Checks,
    Decision,
    Director,
    Filing,
    Version,
    Window,
    evaluate,
)
from services.research.pilot_teams import Seat
from services.simulation.p2_allocation import (
    Budget,
    Exposure,
    Limits,
    Target,
    Unsettled,
    remaining_capacity,
)

ARCHIVE = Path(__file__).resolve().parents[2] / "docs/evidence/p2/director.json"
ABC = (Seat("A", "A-1", "openai"), Seat("B", "B-1", "openai"), Seat("C", "C-1", "deepseek"))
HEAD = Director("CIO-1")
BUDGET = Budget((4000, 3000, 2000), 1000)
A = Target((1000, 800, 0, 1500, 0), 6700)
B = Target((500, 0, 1200, 1000, 0), 7300)
C = Target((0, 1000, 1500, 2000, 0), 5500)
CASH = Target((0,) * 5, 10000)
TICK = timedelta(microseconds=1)


def window(day: int) -> Window:
    return Window(
        clock(day, "freeze"), clock(day, "publish"), clock(day, "director"), clock(day + 1, "open")
    )


PREVIOUS = window(4)
THIS = window(5)
NOW = THIS.director + timedelta(seconds=1)
UNTIL = clock(7, "freeze")
APPROVED = Checks(
    (
        Appointment(ABC[0], True, True),
        Appointment(ABC[1], True, True),
        Appointment(ABC[2], True, True),
    ),
    Appointment(HEAD, True, True),
    account=True,
    prices=True,
    reconciled=True,
    risk=True,
    stopped=False,
)


def old(seat: Seat | Director, value: Budget | Target) -> Version:
    return Version(
        seat,
        1,
        PREVIOUS,
        (PREVIOUS.director if seat is HEAD else PREVIOUS.team) - TICK,
        UNTIL,
        value,
    )


def fresh(seat: Seat | Director, value: Budget | Target) -> Version:
    return Version(
        seat, 2, THIS, (THIS.director if seat is HEAD else THIS.team) - TICK, UNTIL, value
    )


@dataclass(frozen=True, slots=True)
class Case:
    chief: Filing = Filing(old(HEAD, BUDGET), fresh(HEAD, BUDGET))
    a: Filing = Filing(old(ABC[0], A), fresh(ABC[0], A))
    b: Filing = Filing(old(ABC[1], B), fresh(ABC[1], B))
    c: Filing = Filing(old(ABC[2], C), fresh(ABC[2], C))
    checks: Checks = APPROVED
    limits: Limits = Limits()

    def run(self, now: datetime = NOW) -> Decision:
        return evaluate(THIS, now, self.checks, self.chief, (self.a, self.b, self.c), self.limits)


def cases() -> dict[str, Case]:
    b = old(ABC[1], B)
    head = old(HEAD, BUDGET)
    dual = Case(chief=Filing(head, "disconnected"), b=Filing(b, "quota"))
    zero = Budget((4000, 0, 2000), 4000)
    a1, b1, c1 = APPROVED.seats
    paused = replace(APPROVED, seats=(a1, replace(b1, eligible=False), c1))
    return {
        "renew": Case(),
        "both_missed": dual,
        "team_timeout": Case(b=Filing(b, "timeout")),
        "chief_timeout": Case(chief=Filing(head, "timeout")),
        "team_expired": replace(dual, b=Filing(replace(b, until=NOW), "quota")),
        "team_revoked": replace(dual, b=Filing(replace(b, revoked_at=NOW), "quota")),
        "chief_expired": replace(dual, chief=Filing(replace(head, until=NOW), "timeout")),
        "chief_revoked": replace(dual, chief=Filing(replace(head, revoked_at=NOW), "timeout")),
        "team_missing": replace(dual, b=Filing(None, "timeout")),
        "chief_missing": replace(dual, chief=Filing(None, "timeout")),
        "team_unqualified": replace(dual, checks=paused),
        "zero_weight": replace(
            dual, chief=Filing(old(HEAD, zero), "timeout"), b=Filing(None, "quota"), checks=paused
        ),
        "explicit_cash": Case(b=Filing(b, fresh(ABC[1], CASH))),
        "late_cash": Case(
            b=Filing(b, replace(fresh(ABC[1], CASH), sealed=THIS.team)),
            chief=Filing(
                head, replace(fresh(HEAD, Budget((0, 0, 0), 10000)), sealed=THIS.director)
            ),
        ),
        "price_stale": replace(dual, checks=replace(APPROVED, prices=False)),
        "risk_block": replace(dual, checks=replace(APPROVED, risk=False)),
        "revoked_account": replace(dual, checks=replace(APPROVED, account=False)),
        "stopped": replace(dual, checks=replace(APPROVED, stopped=True)),
        "missing_industry": replace(dual, limits=Limits(industries=(1, 1, 2, None, 1))),
        "chief_substitute": replace(
            dual, chief=Filing(replace(head, seat=Director(HEAD.term)), "timeout")
        ),
    }


def _vector(exposure: Exposure) -> list[int]:
    values = (*exposure.stocks[:4], exposure.cash)
    if exposure.stocks[-1] or any(x.denominator != 1 for x in values):
        raise ValueError("四股回归例只能展示整基点")
    return [int(x) for x in values]


def _row(value: Decision) -> dict:
    return {
        "approvedBp": [*value.budget.teams, value.budget.cash] if value.budget else None,
        "targetsBp": [[*t.stocks[:4], t.cash] if t else None for t in value.targets]
        if value.targets
        else None,
        "chief": asdict(value.chief),
        "teams": {
            name: asdict(note) for name, note in zip(("A", "B", "C"), value.teams, strict=True)
        }
        if value.teams
        else None,
        "blocked": value.blocked,
        "activeHold": value.active_hold,
        "beforeBp": _vector(value.result.raw) if value.result else None,
        "limitedBp": _vector(value.result.limited) if value.result else None,
    }


def exercise() -> dict:
    sample = Case().run()
    result = sample.result
    if not result:
        raise ValueError("合成基准不可用")
    buy = Unsettled(1, "甲", 500, 2, "open_buy")

    def size(cash: int, items: tuple[Unsettled, ...]):
        return remaining_capacity(
            result.limited,
            "甲",
            version=2,
            nav_fen=100000000,
            reference_fen=1000,
            held=3000,
            free_fen=cash,
            pending=items,
        )

    rows = {key: _row(case.run()) for key, case in cases().items()}
    if rows["renew"]["limitedBp"] != [550, 520, 660, 1000, 7270]:
        raise ValueError("合成预算与预登记样例不相符")
    if rows["late_cash"]["limitedBp"] != rows["both_missed"]["limitedBp"]:
        raise ValueError("迟到结果改变了原判断")
    return {
        "scope": "SIM-ONLY / AI11",
        "t0": THIS.freeze.isoformat(),
        "t1": THIS.team.isoformat(),
        "t2": THIS.director.isoformat(),
        "checkedAt": NOW.isoformat(),
        "nextPrint": THIS.next_print.isoformat(),
        "budgetBp": [*BUDGET.teams, BUDGET.cash],
        "names": ["甲", "乙", "丙", "丁", "现金"],
        "inputsBp": {
            seat.team: [*v.stocks[:4], v.cash] for seat, v in zip(ABC, (A, B, C), strict=True)
        },
        "cases": rows,
        "capacityShares": {
            "before": size(5000000, ()),
            "net": size(5000000, (buy,)),
            "duplicate": size(5000000, (buy, buy)),
            "insufficientCash": size(2000000, (buy,)),
            "awaitingCancellation": size(5000000, (replace(buy, state="cancel_requested"),)),
        },
        "requests": 0,
        "orders": 0,
        "spendFen": 0,
        "realSessions": 0,
    }


def render() -> str:
    return (
        json.dumps(exercise(), ensure_ascii=False, sort_keys=True, allow_nan=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("--write", action="store_true")
    args = cmd.parse_args()
    payload = render().encode()
    if ARCHIVE.is_symlink():
        raise ValueError("演练输出不得为符号链接")
    if args.write:
        ARCHIVE.write_bytes(payload)
    elif ARCHIVE.read_bytes() != payload:
        raise ValueError("总监演练与归档不同")
    print(f"已复算 {len(cases())} 条合成决定，实际外发和委托均为 0")
