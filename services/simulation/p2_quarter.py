"""Quarterly closes, including initial capital in drawdown and failed plans in coverage.

Receipts, matching and fees are independent of project outlays. Never interpret
a trace as a real account, a request to follow a team or an allocation decision.
"""

from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from fractions import Fraction
from statistics import median
from typing import Literal

from services.market.import_calendar import session_number

from .p2_cohort import CHANNELS, WAITS, Channel, Plan, report

CAP = Fraction(35, 100)
LIMIT = 999_999_999_999
type Route = Literal["phone", "email"]
type Money = int | None


@dataclass(frozen=True, slots=True)
class Close:
    day: date
    equity: Money
    holding: Money
    fees: Money
    plans: int | None
    filled: int | None


def sessions(year: int, quarter: int) -> tuple[date, ...]:
    if (
        type(year) is not int
        or not 2025 <= year <= 2027
        or type(quarter) is not int
        or not 1 <= quarter <= 4
    ):
        raise ValueError("outside the checked review calendar")
    day = date(year, quarter * 3 - 2, 1)
    days = []
    while day.year == year and day.month <= quarter * 3:
        if session_number(day):
            days.append(day)
        day += timedelta(days=1)
    return tuple(days)


def _ok(n: int | None) -> bool:
    return type(n) is int and 0 <= n <= LIMIT


def _bp(r: Fraction) -> int:
    return int(r * 10000 + Fraction(1, 2))


def summarize(year: int, quarter: int, opening: int, rows: tuple[Close, ...]) -> dict:
    if not _ok(opening) or not opening:
        raise ValueError("invalid opening capital")
    calendar = sessions(year, quarter)
    closes = {}
    plans = filled = fees = 0
    enough = True
    complete = 0
    for row in rows:
        if (
            not isinstance(row, Close)
            or type(row.day) is not date
            or row.day not in calendar
            or row.day in closes
        ):
            raise ValueError("duplicate or unexpected close")
        closes[row.day] = row
        for n in (row.equity, row.holding, row.fees, row.plans, row.filled):
            if n is not None and not _ok(n):
                raise ValueError("invalid daily value")
        if row.plans is not None and row.filled is not None:
            if row.plans > 10000 or row.filled > row.plans:
                raise ValueError("invalid plan coverage")
            filled += row.filled
            plans += row.plans
        elif row.plans is not None or row.filled is not None:
            raise ValueError("partial coverage")
        else:
            enough = False
        if row.equity is not None and row.holding is not None:
            if row.holding > row.equity:
                raise ValueError("leveraged path")
            if row.fees is not None:
                fees += row.fees
                complete += 1
    result: dict[str, int | str | None] = dict(
        period=f"{year}Q{quarter}",
        capital=opening,
        complete=complete,
        plans=None,
        covered=None,
        fees=None,
        pnl=None,
        high=None,
        low=None,
        drawdown=None,
        exposure=None,
        breach=None,
    )
    if enough and len(rows) == len(calendar):
        result.update(plans=plans, covered=filled)
    if complete != len(calendar):
        return result
    peak = opening
    peak_day = "OPEN"
    drawdown = exposure = Fraction(0)
    for day in calendar:
        row = closes[day]
        if row.equity is None or row.holding is None:
            raise ValueError("missing valuation")
        if row.equity > peak:
            peak = row.equity
            peak_day = day.isoformat()
        loss = Fraction(peak - row.equity, peak)
        if loss > drawdown:
            drawdown = loss
            result.update(high=peak_day, low=day.isoformat())
        risk = Fraction(row.holding, row.equity or 1)
        if risk > CAP and not result["breach"]:
            result["breach"] = day.isoformat()
        exposure = max(exposure, risk)
    result.update(
        pnl=closes[calendar[-1]].equity - opening,
        fees=fees,
        drawdown=_bp(drawdown),
        exposure=_bp(exposure),
    )
    return result


def versus(book: dict, benchmark: dict, additional: Money, *, same_basis: bool) -> dict:
    if additional is not None and not _ok(additional):
        raise ValueError("invalid outlay")
    match = (
        same_basis is True
        and book["period"] == benchmark["period"]
        and book["capital"] == benchmark["capital"]
        and all(item["pnl"] is not None and not item["breach"] for item in (book, benchmark))
    )
    gap = book["pnl"] - benchmark["pnl"] if match else None
    return dict(
        gap=gap, increment=gap - additional if gap is not None and additional is not None else None
    )


def notification(plans: tuple[Plan, ...], team_rows: list[dict], via: Route) -> dict:
    if via not in ("phone", "email"):
        raise ValueError("unknown channel")
    sent = []
    known = []
    unknown = failed = 0
    for plan, row in zip(plans, team_rows, strict=True):
        if plan.key != row["id"]:
            raise ValueError("wrong order for receipt")
        if row["ordered"] is None:
            continue
        proof = plan.phone if via == "phone" else plan.email
        if proof.known is None or proof.known >= plan.stop:
            unknown += 1
        elif proof.delivered is None:
            failed += 1
        else:
            sent.append(proof.delivered)
            known.append(proof.known)
    return dict(
        confirmed=len(sent),
        failed=failed,
        unknown=unknown,
        delivered=median(sent) if sent else None,
        known=median(known) if known else None,
        p95=sorted(sent)[(95 * len(sent) - 1) // 100] if sent else None,
    )


def mark_path(
    year: int,
    quarter: int,
    marks: dict[date, Money],
    plans: tuple[Plan, ...],
    capital: int,
    channel: Channel,
    wait: int,
) -> dict:
    """Carry forward the shares and cash only. Require a fresh close for every held day."""
    days = sessions(year, quarter)
    if (
        set(marks) != set(days)
        or any(p.day not in marks or p.close != marks[p.day] for p in plans)
        or any(n is not None and (not _ok(n) or not n) for n in marks.values())
        or channel not in CHANNELS
        or type(wait) is not int
        or wait not in WAITS
    ):
        raise ValueError("unmatched market or session")
    ledger = report(plans, capital, wait, channel)
    by_day = {plan.day: row for plan, row in zip(plans, ledger["rows"], strict=True)}
    cash = capital * 100
    held = 0
    rows = []
    statuses = Counter()
    trace = []
    for day in days:
        trade = by_day.get(day)
        fees = filled = 0
        if trade is not None:
            cash, held = trade["cash"], trade["held"]
            fees = trade["fees"] or 0
            filled = int(bool(trade["filled"]))
            statuses[trade["status"]] += 1
        mark = marks[day]
        holding = 0 if not held else None if mark is None else mark * held
        nav = cash + holding if holding is not None else None
        if trade and trade["value"] != nav:
            raise ValueError("valuation mismatch")
        trace.append(
            [
                day.isoformat(),
                nav,
                holding,
                fees,
                int(trade is not None),
                filled,
                trade["status"] if trade else None,
                cash,
                held,
            ]
        )
        rows.append(Close(day, nav, holding, fees, int(trade is not None), filled))
    return dict(
        summary=summarize(year, quarter, capital * 100, tuple(rows)),
        daily=trace,
        statuses=dict(statuses),
        orders=ledger["rows"],
    )
