"""B's end-of-day bridge. Input is settled, single-instrument B-LAG traces only."""

from itertools import combinations

from services.simulation.p2_cohort import WAITS, Channel, Plan, report

PARTS = ("carry", "price", "extra", "fees")


def _prefix(trace: dict, common: int) -> int:
    """Price the common shares in their original fill order, without rounding a VWAP."""
    paid = 0
    left = common
    for kind, shares, unit, _ in trace["steps"]:
        if not left:
            break
        if kind != "filled":
            continue
        take = min(shares, left)
        paid += take * unit
        left -= take
    if left:
        raise ValueError("缺少共同股数对应的成交")
    return paid


def _day(plan: Plan, mark: int | None, opening: int, prior: int | None, a: dict, b: dict) -> dict:
    sign = 1 if plan.side == "buy" else -1
    before, after = a["filled"] or 0, b["filled"] or 0
    shares = after - before
    common = min(before, after)
    same_a, same_b = _prefix(a, common), _prefix(b, common)
    carry: int | None = 0
    if opening:
        carry = None if plan.close is None or mark is None else opening * (plan.close - mark)
    price = sign * (same_a - same_b)
    extra: int | None = 0
    if shares:
        more = (b["notional"] or 0) - same_b - ((a["notional"] or 0) - same_a)
        extra = None if plan.close is None else sign * (shares * plan.close - more)
    fees = (a["fees"] or 0) - (b["fees"] or 0)
    edge = None if a["value"] is None or b["value"] is None else b["value"] - a["value"]
    change = None if prior is None or edge is None else edge - prior
    if (
        change is not None
        and carry is not None
        and extra is not None
        and change != carry + price + extra + fees
    ):
        raise ValueError("当日分项与估值差不符")
    return dict(
        id=plan.key,
        opening=opening,
        common=common,
        difference=shares,
        carry=carry,
        price=price,
        extra=extra,
        fees=fees,
        change=change,
        edge=edge,
    )


def _total(rows: list[dict], field: str) -> int | None:
    return None if any(r[field] is None for r in rows) else sum(r[field] for r in rows)


def pair(plans: tuple[Plan, ...], left: dict, right: dict) -> dict:
    """Positive values favour the longer wait. Missing marks propagate, never forward-fill."""
    if not plans:
        raise ValueError("请保留计划记录")
    rows = []
    opening, prior, mark = 0, 0, None
    for p, a, b in zip(plans, left["rows"], right["rows"], strict=True):
        if a["id"] != p.key or b["id"] != p.key:
            raise ValueError("计划与日结对应错误")
        row = _day(p, mark, opening, prior, a, b)
        rows.append(row)
        opening, prior, mark = b["held"] - a["held"], row["edge"], p.close
    missing = sum(day["change"] is None for day in rows)
    total = {name: _total(rows, name) for name in PARTS}
    best = worst = None
    if not missing:
        gains = [r for r in rows if r["change"] > 0]
        losses = [r for r in rows if r["change"] < 0]
        if gains:
            best = max(gains, key=lambda x: x["change"])["id"]
        if losses:
            worst = min(losses, key=lambda x: x["change"])["id"]
    a, b = left["rows"][-1], right["rows"][-1]
    cash = b["cash"] - a["cash"]
    stock = None if prior is None else opening * (mark or 0)
    if prior is not None:
        if stock is None or cash + stock != prior:
            raise ValueError("期末现金和市值不能还原差额")
        if (
            all(v is not None for v in total.values())
            and sum(v for v in total.values() if v is not None) != prior
        ):
            raise ValueError("累计分项与期末差额不符")
    return dict(
        rows=rows,
        summary=dict(
            parts=total,
            missing=missing,
            best=best,
            worst=worst,
            cash=cash,
            shares=opening,
            stock=stock,
            edge=prior,
        ),
    )


def series(plans: tuple[Plan, ...], capital: int, mode: Channel) -> tuple[dict, dict]:
    books = {w: report(plans, capital, w, mode) for w in WAITS}
    cases = {(a, b): pair(plans, books[a], books[b]) for a, b in combinations(WAITS, 2)}
    return books, cases
