"""One-day channel substitutions on two independent, settled B-LAG histories.

Only A (single throughout) and D (both throughout) may roll to the next plan.
B and C each start from exactly the same wallet as their paired comparison.
"""

from typing import Literal

from .p2_cases import CAPITALS
from .p2_cohort import WAITS, Activation, Plan, _advance, activate, report
from .p2_execution import Position

type Single = Literal["phone", "email"]
type Matrix = tuple[dict, dict, dict, dict]


def coverage(cells: Matrix) -> tuple[int, int, int, int]:
    a, b, c, d = (int((cell["filled"] or 0) > 0) for cell in cells)
    return a, b, c, d


def summary(rows: list[Matrix]) -> dict:
    hits = [coverage(row) for row in rows]
    a, b, c, d = [sum(flags[i] for flags in hits) for i in range(4)]
    return {
        "plans": len(rows),
        "counts": [a, b, c, d],
        "gained": sum(a < d for a, _, _, d in hits),
        "lost": sum(a > d for a, _, _, d in hits),
        "depends": sum(b - a != d - c for a, b, c, d in hits),
        "noOrder": sum(row[0]["status"] == "no_source_order" for row in rows),
        "todayFirst": [b - a, d - b],
        "historyFirst": [c - a, d - c],
    }


def paths(plans: tuple[Plan, ...], capital: int, wait: int, single: Single) -> dict:
    if (
        type(capital) is not int
        or capital not in CAPITALS
        or type(wait) is not int
        or not wait
        or wait not in WAITS
        or single not in ("phone", "email")
        or not plans
    ):
        raise ValueError("需要原渠道、本金、非零等待档及同一组计划")
    team = report(plans, capital, 0, "both")["rows"]
    left = right = Position(plans[0].day, capital * 100)
    groups: dict[str, list[Matrix]] = {"all": [], "buy": [], "sell": []}
    for p, order in zip(plans, team, strict=True):
        if order["ordered"] is None:
            one = two = Activation("no_source_order")
        else:
            one = activate(p, wait, single)
            two = activate(p, wait, "both")
        a, new_left = _advance(left, p, capital, one)
        b, _ = _advance(left, p, capital, two)
        c, _ = _advance(right, p, capital, one)
        d, new_right = _advance(right, p, capital, two)
        left, right = new_left, new_right
        cells = (a, b, c, d)
        groups["all"].append(cells)
        groups[p.side].append(cells)
    rows = groups["all"]
    return {
        "rows": rows,
        "groups": {name: summary(group) for name, group in groups.items()},
        "final": [rows[-1][i]["value"] for i in (0, 3)],
        "fees": [sum(row[i]["fees"] or 0 for row in rows) for i in (0, 3)],
    }
