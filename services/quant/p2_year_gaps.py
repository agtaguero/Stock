"""Post-disclosure stress checks for B-YEAR/1. No new claim, trade or test of significance."""

import re
from collections.abc import Sequence
from datetime import date
from fractions import Fraction
from math import ceil, floor
from typing import Any

from services.quant.p2_year import UNIT, days

FEES = (0, 5, 10, 15, 20, 25, 50)
STRESS = (-500, -250, -200, -100, -50, 0, 50, 100, 200, 250, 500)
CALENDAR = days(date(2026, 1, 1), date(2026, 12, 31))
SLOTS = tuple(
    tuple(x.isoformat() for x in CALENDAR[i : i + 3]) for i in range(0, len(CALENDAR) - 2, 3)
)


def _rows(rows: Sequence[dict[str, Any]]) -> list[tuple[int, tuple[int, ...]]]:
    if len(rows) != len(SLOTS):
        raise ValueError("需全年连续三日窗口")
    output = []
    for index, (r, dates) in enumerate(zip(rows, SLOTS, strict=True)):
        if r.get("days") != list(dates):
            raise ValueError("日期或窗口顺序与全年不符")
        if "gross" not in r or type(r.get("issue")) is not str:
            raise ValueError("缺少窗口状态")
        values = r["gross"]
        if values is None and r["issue"]:
            continue
        if (
            r["issue"]
            or type(values) is not list
            or len(values) != 4
            or not all(type(v) is str and re.fullmatch(r"0|-?[1-9][0-9]{0,27}", v) for v in values)
        ):
            raise ValueError("不能用假设或不完整读数代替可比窗口")
        output.append((index, tuple(int(v) for v in values)))
    return output


def _remove(known: list[tuple[int, int]], total: int) -> dict[str, Any]:
    if total <= 0:
        return {"state": "behind" if known else "empty"}
    order = sorted(known, key=lambda p: (-p[1], p[0]))
    hold = total
    for taken, (index, value) in enumerate(order, 1):
        before = hold
        hold -= value
        if hold <= 0:
            if taken == len(order):
                return {"state": "all", "first": order[0][0]}
            return dict(
                state="reversed",
                first=order[0][0],
                last=index,
                taken=taken,
                before=str(before),
                remaining=str(hold),
            )
    raise AssertionError("移除全部窗口后累计差应为零")


def _one(raw: list[tuple[int, tuple[int, ...]]], pick: int, other: int, fee: int) -> dict[str, Any]:
    pairs = [(i, v[pick] - v[other] - fee * UNIT) for i, v in raw]
    n = len(pairs)
    missing = len(SLOTS) - n
    total = sum(v for _, v in pairs)

    def without(q: int) -> dict[str, Any]:
        values = [v for i, v in pairs if (date.fromisoformat(SLOTS[i][0]).month - 1) // 3 + 1 != q]
        return dict(count=len(values), total=str(sum(values)) if values else None)

    scenarios = []
    line = None
    if n and missing:
        # The first *strictly* positive annual mean can lie on either side of zero.
        line = str(floor(Fraction(-total, missing * UNIT)) + 1)
        scenarios = [str(total + missing * x * UNIT) for x in STRESS]
    return dict(
        pick=pick,
        other=other,
        fee=fee,
        valid=n,
        missing=missing,
        wins=sum(v > 0 for _, v in pairs),
        ties=sum(v == 0 for _, v in pairs),
        losses=sum(v < 0 for _, v in pairs),
        total=str(total) if pairs else None,
        cost=str(max(0, ceil(Fraction(total, n * UNIT)) + fee)) if n else None,
        minimum=line,
        scenarios=scenarios,
        omitted=[without(q) for q in range(1, 5)],
        removal=_remove(pairs, total),
    )


def study(rows: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Four comparison paths, each applied to the same 80 slots, no subsampling."""
    raw = _rows(rows)
    return [_one(raw, pick, other, fee) for pick in (0, 1) for other in (3, 2) for fee in FEES]
