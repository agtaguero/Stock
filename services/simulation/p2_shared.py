"""B-POOL / 1. One deterministic fixture with a shared wallet, never a broker adapter."""

from dataclasses import asdict, dataclass
from typing import Literal

from .p2_cases import BUY_DAY, CAPITALS, SELL_DAY, clock, observation
from .p2_cohort import CHANNELS, WAITS, Channel, Plan, Receipt, activate
from .p2_execution import LOT, Position, Scenario, Side, eligible_volume, fees, lots_for

type Tie = Literal["A1", "B1"]
type Stamp = tuple[int | None, int | None]

NAMES = ("A", "B", "C", "D")
OPEN = (10, 10, 30, 30)
CLOSE = (1020, 1000, 1004, 1000)
BAND = (900, 1100)


@dataclass(frozen=True, slots=True)
class Intent:
    key: str
    issued: int
    side: Side
    weight: int
    limit: int
    cutoff: int
    phone: Stamp = (10, 18)
    email: Stamp = (40, 46)

    @property
    def stock(self) -> int:
        return NAMES.index(self.key[0])

    def quantity(self, initial: int) -> int:
        budget = initial * self.weight // 100
        return lots_for(budget, self.limit) if self.side == "buy" else budget // (1000 * LOT) * LOT

    def timing(self, channel: Channel, minutes: int) -> tuple[int, str, str]:
        # Each plan has its own pair of relative receipt clocks. Expired
        # signals appear at the cutoff, never earlier in the day.
        def receipt(stamp: Stamp) -> Receipt:
            sent, known = stamp
            return Receipt(
                None if sent is None else self.issued + sent,
                None if known is None else self.issued + known,
            )

        reference = Plan(
            self.key,
            1,
            BUY_DAY,
            self.side,
            self.limit,
            BAND,
            None,
            self.cutoff,
            "stop",
            receipt(self.phone),
            receipt(self.email),
            (),
        )
        start = activate(reference, minutes, channel)
        if start.reason == "ready":
            return (
                self.issued if not minutes else int(start.ready or 0),
                start.reason,
                start.via or "",
            )
        at = self.cutoff
        if start.reason == "failed":
            failures = [
                f.known
                for via, f in (("phone", reference.phone), ("email", reference.email))
                if channel in ("both", via) and f.known is not None
            ]
            at = max(failures)
        return at, start.reason, ""

    def stop(self, minutes: int) -> int:
        if self.cutoff == 180:
            return 370 if minutes else 230
        return self.cutoff


PLANS = (
    Intent("C1", 0, "sell", 20, 995, 2500),
    Intent("C2", 50, "sell", 10, 980, 180),
    Intent("A1", 90, "buy", 15, 1020, 180),
    Intent("B1", 90, "buy", 15, 1010, 2500, (10, 70), (10, 50)),
    Intent("C3", 230, "sell", 10, 985, 2500),
    Intent("A2", 230, "buy", 8, 1015, 2500, email=(None, None)),
    Intent("A3", 900, "sell", 10, 1000, 3000, phone=(None, 11)),
)

# stock, market time, known time, price in fen, incremental shares
TAPE = (
    ("C", 30, 31, 1000, 120000),
    ("A", 90, 91, 1001, 30000),
    ("B", 160, 161, 1000, 6000),
    ("A", 170, 171, 1000, 2000),
    ("A", 175, 181, 1001, 40000),
    ("A", 210, 211, 1003, 1000),
    ("A", 229, 230, 1004, 2000),
    ("B", 240, 241, 1010, 4000),
    ("B", 255, 256, 1004, 7000),
    ("A", 310, 311, 999, 5000),
    ("C", 325, 326, 998, 5000),
    ("A", 369, 370, 1000, 3000),
    ("B", 440, 441, 1003, 27000),
    ("C", 570, 571, 1002, 8500),
    ("A", 590, 592, 989, 30000),
    ("A", 650, 651, 997, 21000),
    ("B", 1201, 1202, 1006, 60000),
    ("A", 1220, 1221, 1025, 16000),
    ("C", 2020, 2021, 1004, 65000),
    ("A", 2100, 2101, 998, 95000),
    ("B", 2200, 2201, 1000, 64000),
    ("A", 2810, 2811, 1020, 85000),
    ("A", 2999, 3000, 1024, 12000),
)


def inputs() -> dict:
    return dict(
        name="B-POOL/1",
        names=NAMES,
        initial=OPEN,
        close=CLOSE,
        orders=[asdict(p) for p in PLANS],
        prints=TAPE,
        halted=15,
        repeat=11,
    )


@dataclass(slots=True)
class Order:
    plan: Intent
    queue: int
    size: int
    at: int
    decision: str
    via: str
    stop: int
    scenario: Scenario | None = None
    remaining: int = 0
    notional: int = 0
    charged: int = 0
    filled: int = 0
    pending: int = 0
    released: int = 0

    def hold(self, remaining: int) -> int:
        if self.plan.side == "sell" or not remaining:
            return 0
        ceiling = remaining * self.plan.limit
        return ceiling + fees("buy", self.notional + ceiling) - self.charged

    def open(self, free: int, available: int) -> None:
        if self.decision != "ready":
            return
        p = self.plan
        if self.hold(self.size) > free:
            self.decision = "cash"
        elif p.side == "sell" and self.size > available:
            self.decision = "shares"
        else:
            start = clock(BUY_DAY, p.issued)
            self.scenario = Scenario(
                p.side,
                self.size,
                p.limit,
                BAND,
                1,
                start,
                start,
                clock(BUY_DAY, self.at),
                clock(BUY_DAY, self.stop),
                True,
            )
            self.remaining = self.size
            self.decision = "accepted"

    def result(self) -> dict:
        outcome = self.decision
        if self.scenario:
            outcome = (
                "complete" if self.filled == self.size else "partial" if self.filled else "unfilled"
            )
        return dict(
            key=self.plan.key,
            via=self.via,
            at=self.at,
            size=self.size,
            outcome=outcome,
            filled=self.filled,
            released=self.released,
            pending=self.pending,
            notional=self.notional,
            fees=self.charged,
        )


class _Ledger:
    def __init__(self, initial: int, orders: list[Order]):
        self.cash = initial // 5
        self.orders = orders
        self.shares = [initial * weight // 100 // 1000 for weight in OPEN]
        self.bought = [0] * len(OPEN)
        self.rows: list[dict] = []

    def free(self) -> int:
        return self.cash - sum(o.hold(o.remaining) for o in self.orders)

    def sellable(self, i: int) -> int:
        reserved = sum(
            o.remaining for o in self.orders if o.plan.side == "sell" and o.plan.stock == i
        )
        return self.shares[i] - self.bought[i] - reserved

    def record(
        self, at: int, kind: str, key: str = "", state: str = "", trades: list | None = None
    ):
        available = self.free()
        stocks = []
        for i, n in enumerate(self.shares):
            can_sell = self.sellable(i)
            if can_sell < 0 or not 0 <= self.bought[i] <= n:
                raise ValueError("可卖股数不能为负数")
            stocks.append([n, self.bought[i], n - self.bought[i] - can_sell, can_sell])
        if available < 0 or self.cash < available:
            raise ValueError("冻结金额超出现金")
        if self.rows and self.rows[-1]["at"] > at:
            raise ValueError("记录不能回到过去")
        self.rows.append(
            dict(
                at=at,
                kind=kind,
                key=key,
                state=state,
                trades=trades or [],
                money=[
                    self.cash,
                    self.cash - available,
                    available,
                    sum(o.charged for o in self.orders),
                ],
                stocks=stocks,
                remaining=[o.remaining for o in self.orders],
            )
        )

    def fill(self, o: Order, quantity: int, price: int, at: int) -> list:
        buy = o.plan.side == "buy"
        i = o.plan.stock
        value = price * quantity
        o.notional += value
        charge = fees(o.plan.side, o.notional) - o.charged
        o.charged += charge
        o.remaining -= quantity
        o.filled += quantity
        if o.plan.cutoff <= at < o.stop:
            o.pending += quantity
        if o.remaining < 0 or not o.scenario or at >= o.stop:
            raise ValueError("不得超量或到期后成交")
        self.cash += (-value if buy else value) - charge
        self.shares[i] += quantity if buy else -quantity
        self.bought[i] += quantity if buy else 0
        return [o.plan.key, quantity, price, charge]

    def process(self, sequence: int, item: tuple[str, int, int, int, int], duplicate: bool) -> None:
        symbol, event, at, price, volume = item
        key = str(sequence)
        if duplicate:
            self.record(at, "print", key, "duplicate")
            return
        obs = observation(
            BUY_DAY,
            sequence,
            event,
            price,
            volume,
            delay=at - event,
            status="halted" if sequence == 15 else "trading",
        )
        entries = []
        reason = "idle"
        capacity = 0
        for o in self.orders:
            if o.plan.key[0] != symbol or not o.remaining or o.scenario is None:
                continue
            candidate, allowed = eligible_volume(o.scenario, obs)
            if allowed:
                entries.append(o)
                capacity = allowed
            elif reason == "idle":
                reason = candidate
        if not entries:
            self.record(at, "print", key, reason)
            return
        both = len({o.plan.side for o in entries}) > 1

        def priority(o: Order):
            limit = -o.plan.limit if o.plan.side == "buy" else o.plan.limit
            return (0 if both else limit, o.at, o.queue)

        trades = []
        for o in sorted(entries, key=priority):
            if not capacity:
                break
            qty = min(o.remaining, capacity)
            trades.append(self.fill(o, qty, price + (1 if o.plan.side == "buy" else -1), at))
            capacity -= qty
        self.record(at, "print", key, "filled", trades)


def validate_tape(data: tuple) -> None:
    if type(data) is not tuple or len(data) != len(TAPE) + 1:
        raise ValueError("缺少逐笔记录")
    seen = {}
    last = -1
    for seq, item in data:
        if (
            type(seq) is not int
            or not 1 <= seq <= len(TAPE)
            or type(item) is not tuple
            or len(item) != 5
        ):
            raise ValueError("合成输入编号或字段错误")
        if type(item[0]) is not str or any(type(x) is not int for x in item[1:]):
            raise ValueError("逐笔字段类型不符")
        if item[2] < last:
            raise ValueError("不能按事后信息重排")
        last = item[2]
        if seq in seen and (item != seen[seq] or seq != 11):
            raise ValueError("重复记录冲突")
        if item != TAPE[seq - 1]:
            raise ValueError("固定标的或增量不符")
        seen[seq] = item
    if len(seen) != len(TAPE):
        raise ValueError("缺少逐笔记录")


def chronological() -> tuple:
    values = tuple(enumerate(TAPE, 1))
    return values[:11] + values[10:]


def _run(initial: int, minutes: int, channel: Channel, tie: Tie, source: set[str] | None) -> dict:
    priority = [p.key for p in PLANS]
    if tie == "B1":
        priority[2:4] = ["B1", "A1"]
    orders = []
    events = []
    for index, p in enumerate(PLANS):
        at, reason, via = p.timing(channel, minutes)
        if source is not None and p.key not in source:
            at, reason, via = p.issued, "no_source", ""
        rank = priority.index(p.key)
        order = Order(p, rank, p.quantity(initial), at, reason, via, p.stop(minutes))
        orders.append(order)
        if p.cutoff < order.stop:
            events.append((p.cutoff, 0, index, index))
        events.append((order.stop, 1, index, index))
        events.append((at, 2, rank, index))
    data = chronological()
    validate_tape(data)
    for j, (_, item) in enumerate(data):
        events.append((item[2], 3, j, j))
    book = _Ledger(initial, orders)
    book.record(0, "opening")
    seen = set()
    for at, stage, _, index in sorted(events):
        if stage == 3:
            seq, item = data[index]
            book.process(seq, item, seq in seen)
            seen.add(seq)
            continue
        o = orders[index]
        key = o.plan.key
        if stage == 2:
            o.open(book.free(), book.sellable(o.plan.stock))
            book.record(at, "apply", key, o.decision)
        elif stage == 0 and o.remaining:
            book.record(at, "cancel", key, "waiting")
        elif stage == 1 and o.remaining:
            o.released = o.remaining
            o.remaining = 0
            book.record(at, "release", key, "confirmed" if o.plan.cutoff < at else "expired")
    if any(o.remaining or o.scenario and o.filled + o.released != o.size for o in orders):
        raise ValueError("有委托未结清")
    book.record(19800, "close")
    value = book.cash + sum(n * p for n, p in zip(book.shares, CLOSE, strict=True))
    extra = book.sellable(0) >= LOT
    available = [
        Position(BUY_DAY, book.cash, n, today).roll(SELL_DAY).sellable
        for n, today in zip(book.shares, book.bought, strict=True)
    ]
    return dict(
        rows=book.rows,
        orders=[o.result() for o in orders],
        profit=value - initial,
        fees=sum(o.charged for o in orders),
        extra=extra,
        nextDay=available,
    )


def replay(capital: int, minutes: int, channel: Channel, tie: Tie) -> dict:
    """Run one frozen B-POOL account. No external events or instructions are accepted."""
    if (
        type(capital) is not int
        or capital not in CAPITALS
        or type(minutes) is not int
        or minutes not in WAITS
        or type(channel) is not str
        or channel not in CHANNELS
        or (minutes == 0 and channel != "both")
        or type(tie) is not str
        or tie not in ("A1", "B1")
    ):
        raise ValueError("请选择固定的本金、渠道、等待和同刻顺序")
    base = _run(capital * 100, 0, "both", tie, None)
    if not minutes:
        return base
    accepted = {
        r["key"] for r in base["orders"] if r["outcome"] in ("complete", "unfilled", "partial")
    }
    return _run(capital * 100, minutes, channel, tie, accepted)
