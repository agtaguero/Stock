"""D's independent replay from observations; no calls into B's matching or attribution code."""

from dataclasses import dataclass
from datetime import datetime, time, timedelta
from typing import Any

from services.market.instruments import SHANGHAI
from services.simulation.p2_cohort import Channel, Plan

DELAYS = (0, 1, 5, 15, 30)


def _same(actual: Any, expected: Any) -> None:
    if type(actual) is not type(expected) or actual != expected:
        raise ValueError("逐项核对不符")
    if isinstance(actual, dict):
        for k, v in actual.items():
            _same(v, expected[k])
    if isinstance(actual, list):
        for a, b in zip(actual, expected, strict=True):
            _same(a, b)


def _fee(amount: int, selling: bool) -> int:
    if not amount:
        return 0

    def rounded(unit: int) -> int:
        q, r = divmod(amount * unit, 100_000)
        return q + int(2 * r >= 100_000)

    return max(rounded(30), 500) + rounded(1) + (rounded(50) if selling else 0)


def _start(p: Plan, delay: int, mode: Channel, issued: bool) -> tuple[str, str | None, int | None]:
    if not delay:
        return "ready", "team", 0
    if not issued:
        return "no_source_order", None, None
    options = []
    failed = True
    for name, d in [("phone", p.phone), ("email", p.email)]:
        if mode != name and mode != "both":
            continue
        if d.known is None or d.known >= p.stop:
            failed = False
            continue
        if d.delivered is not None:
            options.append((max(d.known, d.delivered + delay * 60), name))
    if not options:
        return ("failed" if failed else "unconfirmed"), None, None
    t, route = min(options)
    if len(options) == 2 and options[0][0] == options[1][0]:
        route = "both"
    return ("ready" if t < p.stop else "expired"), route, t


@dataclass(frozen=True)
class Balance:
    cash: int
    qty: int
    traded: int
    amount: int
    fee: int
    value: int | None
    fills: tuple[tuple[int, int], ...]
    ordered: bool


def _audit_day(
    p: Plan,
    actual: dict,
    principal: int,
    mode: Channel,
    delay: int,
    issued: bool,
    cash: int,
    qty: int,
) -> Balance:
    status, via, start = _start(p, delay, mode, issued)
    selling = p.side == "sell"
    target = 0
    if status == "ready":
        if selling:
            target = qty
        else:
            budget = min(cash, principal * 15)
            target = budget // (100 * p.limit) * 100
            while target and target * p.limit + _fee(target * p.limit, False) > budget:
                target -= 100
        if not target:
            status = "no_position" if selling else "no_cash"
    gross = charged = done = 0
    initial = qty
    fills = []
    steps = []
    if target:
        if start is None:
            raise ValueError("未取得起点")
        zero = datetime.combine(p.day, time(9, 30), SHANGHAI)
        last = zero
        close = zero + timedelta(seconds=p.stop)
        for seq, obs in enumerate(p.tape, 1):
            if (
                obs.sequence != seq
                or last > obs.matched
                or obs.event < zero
                or obs.event > obs.matched
            ):
                raise ValueError("逐笔顺序不符")
            last = obs.matched
            px = obs.price_fen + (-1 if selling else 1)
            low, high = p.band
            if done == target and obs.matched < close:
                reason = "complete"
            elif obs.event <= zero + timedelta(seconds=start):
                reason = "not_after_activation"
            elif obs.matched >= close:
                reason = "expired"
            elif obs.evidence != "print":
                reason = "insufficient_evidence"
            elif obs.matched > obs.event + timedelta(seconds=5):
                reason = "stale"
            elif obs.status != "trading":
                reason = obs.status
            elif min(px, obs.price_fen) < low or max(px, obs.price_fen) > high:
                reason = "outside_band"
            elif (selling and px < p.limit) or (not selling and px > p.limit):
                reason = "outside_limit"
            elif obs.volume < 1000:
                reason = "no_lot"
            else:
                take = 100 * min((target - done) // 100, obs.volume // 1000)
                paid = _fee(gross + take * px, selling)
                balance = cash + (take * px if selling else -take * px) - (paid - charged)
                if balance < 0:
                    steps.append(["fee_shortfall", 0, None, 0])
                    continue
                cash = balance
                qty += -take if selling else take
                if qty < 0 or qty % 100:
                    raise ValueError("可卖持仓或手数有误")
                gross += take * px
                done += take
                fills.append((take, px))
                steps.append(["filled", take, px, paid - charged])
                charged = paid
                continue
            steps.append([reason, 0, None, 0])
        status = "unfilled" if not done else "complete" if done == target else "partial"
    value = None if qty and p.close is None else cash + qty * (p.close or 0)
    _same(
        actual,
        dict(
            id=p.key,
            status=status,
            via=via,
            start=start,
            ordered=target or None,
            filled=done if target else None,
            cancelled=target - done if target else None,
            notional=gross if target else None,
            fees=charged if target else None,
            cash=cash,
            held=qty,
            sellable=qty if selling else initial,
            value=value,
            steps=steps,
        ),
    )
    return Balance(cash, qty, done, gross, charged, value, tuple(fills), bool(target))


def check_books(
    plans: tuple[Plan, ...], principal: int, mode: Channel, books: dict
) -> dict[int, list[Balance]]:
    if (
        principal not in (100_000, 200_000, 300_000, 1_000_000)
        or type(principal) is not int
        or mode not in ("phone", "email", "both")
        or not plans
    ):
        raise ValueError("复算范围不符")
    if set(books) != set(DELAYS) or any(type(k) is not int for k in books):
        raise ValueError("档位不符")
    if len({p.key for p in plans}) != len(plans) or any(
        a.day >= b.day for a, b in zip(plans, plans[1:], strict=False)
    ):
        raise ValueError("计划乱序或重复")
    verified: dict[int, list[Balance]] = {}
    for delay in DELAYS:
        balance = []
        cash = principal * 100
        held = 0
        history = books[delay]
        for i, (p, actual) in enumerate(zip(plans, history["rows"], strict=True)):
            released = not delay or verified[0][i].ordered
            job = _audit_day(p, actual, principal, mode, delay, released, cash, held)
            balance.append(job)
            cash, held = job.cash, job.qty
        _same(history["fees"], sum(j.fee for j in balance))
        _same(history["final"], balance[-1].value)
        verified[delay] = balance
    return verified


def _suffix(day: Balance, count: int) -> int:
    result = 0
    for shares, unit in reversed(day.fills):
        result += unit * min(shares, count)
        count = max(0, count - shares)
    if count:
        raise ValueError("无法核对额外数量")
    return result


def _replica(plans: tuple[Plan, ...], left: list[Balance], right: list[Balance]) -> dict:
    days = []
    last_gap: int | None = 0
    start = 0
    last_mark: int | None = None
    worst = best = None
    low = high = 0
    for p, x, y in zip(plans, left, right, strict=True):
        gap = None if x.value is None or y.value is None else y.value - x.value
        change = None if gap is None or last_gap is None else gap - last_gap
        surplus = y.traded - x.traded
        tail = _suffix(y, max(0, surplus)) - _suffix(x, max(0, -surplus))
        direction = 1 if p.side == "sell" else -1
        same = direction * (y.amount - x.amount - tail)
        fee = x.fee - y.fee
        extra = (
            None if surplus and p.close is None else direction * (tail - surplus * (p.close or 0))
        )
        if change is not None and extra is not None:
            drift = change - same - extra - fee
        elif not start:
            drift = 0
        elif last_mark is None or p.close is None:
            drift = None
        else:
            drift = start * p.close - start * last_mark
        if change is not None and change > high:
            best, high = p.key, change
        if change is not None and change < low:
            worst, low = p.key, change
        days.append(
            dict(
                id=p.key,
                opening=start,
                common=(y.traded + x.traded - abs(surplus)) // 2,
                difference=surplus,
                carry=drift,
                price=same,
                extra=extra,
                fees=fee,
                change=change,
                edge=gap,
            )
        )
        last_gap = gap
        start = y.qty - x.qty
        last_mark = p.close
    missing = sum(d["change"] is None for d in days)
    cash = right[-1].cash - left[-1].cash
    parts = {}
    for name in ("carry", "price", "extra", "fees"):
        values = [d[name] for d in days]
        parts[name] = None if None in values else sum(values)
    return dict(
        rows=days,
        summary=dict(
            parts=parts,
            missing=missing,
            worst=None if missing else worst,
            best=None if missing else best,
            cash=cash,
            shares=start,
            stock=None if last_gap is None else last_gap - cash,
            edge=last_gap,
        ),
    )


def verify(
    plans: tuple[Plan, ...], principal: int, mode: Channel, books: dict, cases: dict
) -> None:
    d = check_books(plans, principal, mode, books)
    expected = {(a, b): _replica(plans, d[a], d[b]) for a in DELAYS for b in DELAYS if a < b}
    _same(cases, expected)
