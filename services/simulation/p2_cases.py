"""Two independent frozen cases. Neither changes the B-TEST reminder or B-SIX research."""

from dataclasses import asdict
from datetime import date, datetime, time, timedelta

from services.following.delay import compare
from services.market.instruments import SHANGHAI, next_session

from .p2_execution import (
    Evidence,
    Position,
    Print,
    Result,
    Scenario,
    Side,
    Status,
    lots_for,
    simulate,
)

BUY_DAY = date(2026, 12, 31)
SELL_DAY = next_session(BUY_DAY)
STOP = 1_500
LIMIT = 2_050
CAPITALS = (100_000, 200_000, 300_000, 1_000_000)
TARGET_BP = 1_500
RECEIPTS = {"both": (10, 40), "email": (None, 40), "unknown": (None, None)}


def clock(day: date, second: int) -> datetime:
    return datetime.combine(day, time(9, 30), SHANGHAI) + timedelta(seconds=second)


def scenario(
    day: date,
    side: Side,
    count: int,
    start_s: int = 0,
    *,
    limit: int | None = None,
    slip: int = 1,
    stop_s: int = STOP,
) -> Scenario:
    prior = {BUY_DAY: date(2026, 12, 30), SELL_DAY: BUY_DAY}[day]
    return Scenario(
        side,
        count,
        limit if limit is not None else (LIMIT if side == "buy" else 2_040),
        (900, 1_100) if limit is not None else (1_900, 2_200),
        slip,
        datetime.combine(prior, time(15, 20), SHANGHAI),
        clock(day, start_s - 1),
        clock(day, start_s),
        clock(day, stop_s),
        True,
    )


def observation(
    day: date,
    seq: int,
    second: int,
    price: int,
    volume: int,
    *,
    delay: int = 0,
    status: Status = "trading",
    evidence: Evidence = "print",
) -> Print:
    event = clock(day, second)
    available = clock(day, second + delay)
    return Print(
        seq, event, event, available, available, available, price, volume, status, evidence
    )


def _buy() -> tuple[Print, ...]:
    first = observation(BUY_DAY, 2, 1, 2039, 3000)
    return (
        observation(BUY_DAY, 1, 0, 2030, 5000),
        first,
        first,
        observation(BUY_DAY, 3, 69, 2029, 5000, delay=2, evidence="snapshot"),
        observation(BUY_DAY, 4, 70, 2019, 5000, delay=1, evidence="snapshot"),
        observation(BUY_DAY, 5, 71, 2009, 8000, status="halted"),
        observation(BUY_DAY, 6, 72, 2050, 6000),
        observation(BUY_DAY, 7, 75, 2046, 4000),
        observation(BUY_DAY, 8, 311, 2035, 999),
        observation(BUY_DAY, 9, 911, 2047, 9000, evidence="snapshot"),
        observation(BUY_DAY, 10, 920, 2040, 9000, delay=6),
        observation(BUY_DAY, 11, 1499, 2010, 9000, delay=1),
    )


def _sell() -> tuple[Print, ...]:
    return (
        observation(SELL_DAY, 1, 1, 2071, 2000),
        observation(SELL_DAY, 2, 75, 2061, 2000),
        observation(SELL_DAY, 3, 311, 2100, 9000, evidence="daily"),
        observation(SELL_DAY, 4, 911, 2040, 8000),
        observation(SELL_DAY, 5, 920, 1900, 9000, status="locked_down"),
    )


def _summary(outcome: Result) -> dict:
    # An unclosed position is not a realized profit. Never fill in a closing mark.
    return {
        "status": outcome.reason,
        "filled": outcome.filled,
        "cancelled": outcome.cancelled,
        "notionalFen": outcome.notional_fen,
        "feesFen": outcome.fees_fen,
        "cashFen": outcome.end.cash_fen,
        "shares": outcome.end.shares,
        "sellable": outcome.end.sellable,
        "navFen": None if outcome.end.shares else outcome.end.cash_fen,
        "steps": [asdict(step) for step in outcome.steps],
    }


def cases(yuan: int, delivery: str) -> list[dict]:
    """Reuse only the delay clock, never B-TEST asks, receipts, quantities or conclusions."""
    if type(yuan) is not int or yuan not in CAPITALS or delivery not in RECEIPTS:
        raise ValueError("只接受预先登记的本金和合成回执情景")
    phone, email = RECEIPTS[delivery]
    times = compare(
        (), limit_fen=LIMIT, stop_s=STOP, phone_received_s=phone, email_received_s=email
    )
    start = Position(BUY_DAY, yuan * 100)
    budget = start.cash_fen * TARGET_BP // 10_000
    size = lots_for(budget, LIMIT)
    rows = []
    for case in times:
        entry = {
            "label": case.label if case.start_s != 0 else "零延迟",
            "startSeconds": case.start_s,
            "budgetFen": budget,
            "target": size,
            "buy": None,
            "sell": None,
            "sellStatus": "no_position",
        }
        if case.start_s is None or case.start_s >= STOP:
            entry["buyStatus"] = "unconfirmed" if case.start_s is None else "expired"
        else:
            buy = simulate(start, scenario(BUY_DAY, "buy", size, case.start_s), _buy())
            entry.update(buyStatus=buy.reason, buy=_summary(buy))
            if buy.filled:
                opened = buy.end.roll(SELL_DAY)
                sell = simulate(
                    opened, scenario(SELL_DAY, "sell", opened.sellable, case.start_s), _sell()
                )
                entry.update(sellStatus=sell.reason, sell=_summary(sell))
        rows.append(entry)
    return rows


def reference() -> dict:
    """Reproduce the separate fen-by-fen example in docs/checks-1.0.0.md."""
    start = Position(BUY_DAY, 10_000_000)
    buy = simulate(
        start,
        scenario(BUY_DAY, "buy", 1_000, limit=1_000, slip=0),
        (observation(BUY_DAY, 1, 1, 1_000, 10_000),),
    )
    today = simulate(
        buy.end, scenario(BUY_DAY, "sell", 400, limit=1_050, start_s=1800, stop_s=3300, slip=0), ()
    )
    opened = buy.end.roll(SELL_DAY)
    event = observation(SELL_DAY, 1, 1, 1_050, 4_000)
    sell = simulate(opened, scenario(SELL_DAY, "sell", 400, limit=1_050, slip=0), (event, event))
    return {
        "cashAfterBuyFen": buy.end.cash_fen,
        "buyFeeFen": buy.fees_fen,
        "firstNavFen": buy.end.value(1020),
        "sameDaySell": today.reason,
        "nextSellable": opened.sellable,
        "cashAfterSaleFen": sell.end.cash_fen,
        "sellFeeFen": sell.fees_fen,
        "finalShares": sell.end.shares,
        "finalNavFen": sell.end.value(1040),
        "duplicates": sum(s.reason == "duplicate" for s in sell.steps),
    }
