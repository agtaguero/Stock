"""Match voluntary, anonymous notes after replay. Never feed them back into simulation."""

import re
from dataclasses import dataclass, field

from .p2_cohort import PLANS, Channel, Plan, _num, _table
from .p2_read_times import Route, Viewed, _percentiles, read_views, trial

ACTIONS = (
    "series,id,revision,day,side,route,action,decision_s,logged_s,ordered,filled,amount_fen,fee_fen"
)
STATES = ("blank", "skip", "pending", "unfilled", "partial", "complete")
REASONS = (
    "blank",
    "unissued",
    "channel",
    "failed",
    "unconfirmed",
    "unseen",
    "expired",
    "after",
    "early",
    "same",
    "late",
    "other",
    "paired",
)


@dataclass(frozen=True, slots=True, repr=False)
class Choice:
    route: Route
    decision: int
    logged: int
    ordered: int | None = None
    filled: int | None = None
    amount: int | None = None
    fee: int | None = None

    @property
    def status(self) -> str:
        if self.ordered is None:
            return "skip"
        if self.filled is None:
            return "pending"
        if self.filled == 0:
            return "unfilled"
        return "partial" if self.filled < self.ordered else "complete"


@dataclass(frozen=True, slots=True)
class Entry:
    viewed: Viewed = field(repr=False)
    choice: Choice | None = field(repr=False)


def _choice(plan: Plan, cells: list[str]) -> Choice | None:
    if not any(cells):
        return None
    route, action, decision, logged, qty, fills, amount, fee = cells
    if route not in ("phone", "email"):
        raise ValueError("本人记录请写明参考的单一路径")
    decided = _num(decision, 0, 48_600)
    stamp = _num(logged, decided, 48_600)
    if action == "skip" and not any(cells[4:]):
        return Choice(route, decided, stamp)
    if action != "order":
        raise ValueError("不操作时不能填写数量、金额或费用")
    ordered = _num(qty, 1, 1_000_000)
    if not any(cells[5:]):
        return Choice(route, decided, stamp, ordered)
    filled = _num(fills, 0, ordered)
    if not re.fullmatch(r"0|[1-9][0-9]{0,12}", amount):
        raise ValueError("请按分填写本人不含费成交金额")
    value = int(amount)
    if not plan.band[0] * filled <= value <= plan.band[1] * filled:
        raise ValueError("本人金额与数量或当日价格范围不符")
    fees = _num(fee, 0, 999_999_999) if fee else None
    return Choice(route, decided, stamp, ordered, filled, value, fees)


def read_actions(plans: bytes, prints: bytes, views: bytes, actions: bytes) -> tuple[Entry, ...]:
    items = read_views(plans, prints, views)
    keys = _table(plans, PLANS, 120)
    records = _table(actions, ACTIONS, 120)
    if len(records) != len(keys):
        raise ValueError("本人记录与计划逐行对应，缺项留空")
    result = []
    for viewed, key, row in zip(items, keys, records, strict=True):
        if row[:5] != key[:5]:
            raise ValueError("组号、计划、修订、日期或方向与计划不符")
        result.append(Entry(viewed, _choice(viewed.plan, row[5:])))
    return tuple(result)


def price_delta(personal: int, units: int, simulated: int, shares: int) -> int:
    """Thousandths of a yuan. Round the signed difference once, half away from zero."""
    a = (personal * shares - simulated * units) * 10
    b = units * shares
    return (1 if a >= 0 else -1) * ((2 * abs(a) + b) // (2 * b))


def _time(
    entry: Entry, simulated: dict, mode: Channel, wait: int
) -> tuple[str, int | None, int | None]:
    choice = entry.choice
    if choice is None:
        return "blank", None, None
    if simulated["reason"] == "no_source_order":
        return "unissued", None, None
    route = choice.route
    if mode not in ("both", route):
        return "channel", None, None
    item = entry.viewed
    plan = item.plan
    receipt = plan.phone if route == "phone" else plan.email
    if receipt.known is None:
        return "unconfirmed", None, None
    if receipt.delivered is None:
        return "failed", None, None
    note = item.phone if route == "phone" else item.email
    if note is None:
        return "unseen", None, None
    ready = max(receipt.delivered + 60 * wait, receipt.known, note.recorded)
    if ready >= plan.stop:
        return "expired", ready, None
    if choice.decision >= plan.stop:
        return "after", ready, None
    if choice.decision < ready:
        return "early", ready, None
    if choice.decision == ready:
        return "same", ready, None
    if choice.logged >= plan.stop:
        return "late", ready, None
    if simulated["seen"]["via"] not in ("both", route):
        return "other", ready, None
    if simulated["seen"]["start"] != ready:
        raise ValueError("同路起点不符")
    return "paired", ready, choice.decision - note.seen


def _compare(entry: Entry, simulated: dict, mode: Channel, wait: int) -> dict:
    reason, ready, lag = _time(entry, simulated, mode, wait)
    choice, seen = entry.choice, simulated["seen"]
    diff = None
    if reason == "paired" and choice and choice.amount and choice.filled and seen["filled"]:
        diff = price_delta(choice.amount, choice.filled, seen["notional"], seen["filled"])
    return dict(
        state=choice.status if choice else "blank",
        reason=reason,
        ready=ready,
        lag=lag,
        late=choice.logged >= entry.viewed.plan.stop if choice else None,
        delta=diff,
    )


def _summary(
    entries: tuple[Entry, ...], rows: list[dict], original: list[dict], scope: str
) -> dict:
    subset = [
        (e, r, t)
        for e, r, t in zip(entries, rows, original, strict=True)
        if scope in ("all", e.viewed.plan.side)
    ]
    counts = {k: 0 for k in STATES}
    reasons = {k: 0 for k in REASONS}
    lags, fees = [], []
    late = orders = reported = paper = pairs = 0
    for entry, row, replay in subset:
        counts[row["state"]] += 1
        reasons[row["reason"]] += 1
        if row["late"]:
            late += 1
        action = entry.choice
        if action and action.ordered is not None:
            orders += 1
            if action.fee is not None:
                fees.append(action.fee)
        if row["reason"] == "paired":
            lags.append(row["lag"])
            reported += int(row["state"] in ("partial", "complete"))
            paper += int(bool(replay["seen"]["filled"]))
            pairs += int(row["delta"] is not None)
    return dict(
        total=len(subset),
        counts=counts,
        reasons=reasons,
        late=late,
        orders=orders,
        fees=[len(fees), sum(fees) if fees else None, orders - len(fees)],
        times=_percentiles(lags),
        reported=reported,
        paper=paper,
        pairs=pairs,
    )


def compare_actions(entries: tuple[Entry, ...], capital: int, wait: int, mode: Channel) -> dict:
    # This immutable replay gets no personal decision, quantity or fee.
    replay = trial(tuple(e.viewed for e in entries), capital, wait, mode)
    rows = [_compare(e, day, mode, wait) for e, day in zip(entries, replay["rows"], strict=True)]
    summary = {key: _summary(entries, rows, replay["rows"], key) for key in ("all", "buy", "sell")}
    return dict(rows=rows, summary=summary, replay=replay)
