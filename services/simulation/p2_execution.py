"""A pure, one-symbol, one-order exercise for the P2 rules shared with P3.

SIM-RULES is a fictional instrument. No price lookup, broker, account, durable
order or external effect. A unit of money is one fen. Rates are test inputs.
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Literal

from services.market.instruments import Phase, is_session, local, next_session, phase

type Side = Literal["buy", "sell"]
type Status = Literal["trading", "unknown", "halted", "locked_up", "locked_down"]
type Evidence = Literal["print", "snapshot", "daily"]
LOT = 100
PARTICIPATION_BP = 1_000
SYMBOL = "SIM-RULES"
MAXIMUM = 2**53 - 1


def _integer(value: int, minimum: int = 0) -> int:
    if type(value) is not int or not minimum <= value <= MAXIMUM:
        raise ValueError("模拟数量或金额须为范围内的整数")
    return value


def _day(day: date) -> None:
    if type(day) is not date or not is_session(day):
        raise ValueError("不在演练开市日内")


def _side(side: Side) -> None:
    if type(side) is not str or side not in ("buy", "sell"):
        raise ValueError("无效的模拟方向")


def fees(side: Side, notional_fen: int) -> int:
    """Synthetic schedule per order. Compute on cumulative value, not per print."""
    _side(side)
    if not _integer(notional_fen):
        return 0

    def cost(tenth_bp: int) -> int:
        return (notional_fen * tenth_bp + 50_000) // 100_000

    return max(500, cost(30)) + cost(1) + (cost(50) if side == "sell" else 0)


def _buy_cost(notional: int) -> int:
    return notional + fees("buy", notional)


def lots_for(budget_fen: int, limit_fen: int) -> int:
    """Whole lots, including maximum fees. Never round a smaller portfolio from a larger one."""
    _integer(budget_fen)
    _integer(limit_fen, 1)
    lo, hi = 0, budget_fen // (limit_fen * LOT)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if _buy_cost(mid * limit_fen * LOT) <= budget_fen:
            lo = mid
        else:
            hi = mid - 1
    return lo * LOT


@dataclass(frozen=True, slots=True)
class Position:
    """A settled result with no open order. Cash includes any intraday proceeds."""

    day: date
    cash_fen: int
    shares: int = 0
    bought_today: int = 0

    def __post_init__(self) -> None:
        _day(self.day)
        _integer(self.cash_fen)
        if _integer(self.bought_today) > _integer(self.shares):
            raise ValueError("当日新增超过持仓")

    @property
    def sellable(self) -> int:
        return self.shares - self.bought_today

    def roll(self, tomorrow: date) -> "Position":
        if tomorrow != next_session(self.day):
            raise ValueError("须按下一开市日结转，不能跳日")
        return Position(tomorrow, self.cash_fen, self.shares)

    def value(self, mark_fen: int) -> int:
        return _integer(self.cash_fen + self.shares * _integer(mark_fen, 1))


@dataclass(frozen=True, slots=True)
class Scenario:
    side: Side
    shares: int
    limit_fen: int
    band: tuple[int, int]
    slip_fen: int
    sealed: datetime
    approved: datetime
    effective: datetime
    stop: datetime
    risk_passed: bool
    symbol: str = SYMBOL

    def __post_init__(self) -> None:
        _side(self.side)
        if type(self.risk_passed) is not bool or self.symbol != SYMBOL:
            raise ValueError("只处理已标明风控结果的固定合成样例")
        if _integer(self.shares, 1) % LOT:
            raise ValueError("本轮只核对整手场景")
        if type(self.band) is not tuple or len(self.band) != 2:
            raise ValueError("缺少冻结的价格上下界")
        lo, hi = self.band
        if not _integer(lo, 1) <= _integer(self.limit_fen, 1) <= _integer(hi, 1):
            raise ValueError("限价超出冻结价格带")
        _integer(self.slip_fen)
        _integer(self.shares * hi)
        start, stop = local(self.effective), local(self.stop)
        if not local(self.sealed) <= local(self.approved) <= start < stop:
            raise ValueError("封存、风控、生效和停止时刻矛盾")
        if phase(start) != Phase.CONTINUOUS or start.date() != stop.date():
            raise ValueError("本轮限同一开市日连续竞价")


@dataclass(frozen=True, slots=True)
class Print:
    """One synthetic incremental observation, never a cumulative day volume."""

    sequence: int
    event: datetime
    published: datetime
    received: datetime
    checked: datetime
    matched: datetime
    price_fen: int
    volume: int
    status: Status = "trading"
    evidence: Evidence = "print"
    symbol: str = SYMBOL

    def __post_init__(self) -> None:
        _integer(self.sequence, 1)
        _integer(self.price_fen, 1)
        _integer(self.volume)
        if self.symbol != SYMBOL or self.evidence not in ("print", "daily", "snapshot"):
            raise ValueError("仅接受合成标的和登记的证据类别")
        if self.status not in ("trading", "unknown", "halted", "locked_up", "locked_down"):
            raise ValueError("未登记的状态")
        times = [
            local(t)
            for t in (self.event, self.published, self.received, self.checked, self.matched)
        ]
        if times != sorted(times):
            raise ValueError("市场、发布、接收、可用和模拟撮合时序矛盾")


@dataclass(frozen=True, slots=True)
class Step:
    sequence: int
    reason: str
    filled: int
    price_fen: int | None
    fee_fen: int
    cash_fen: int
    free_fen: int
    frozen_fen: int
    sellable: int
    frozen_shares: int
    remaining: int


@dataclass(frozen=True, slots=True)
class Result:
    reason: str
    filled: int
    cancelled: int
    notional_fen: int
    fees_fen: int
    end: Position
    steps: tuple[Step, ...]


def _price(plan: Scenario, obs: Print) -> int:
    return obs.price_fen + (plan.slip_fen if plan.side == "buy" else -plan.slip_fen)


def eligible_volume(plan: Scenario, obs: Print) -> tuple[str, int]:
    """Return one print's total capacity, before allocation across competing orders."""
    if obs.event <= plan.effective:
        return "not_after_activation", 0
    if obs.matched >= plan.stop:
        return "expired", 0
    if obs.evidence != "print":
        return "insufficient_evidence", 0
    if phase(obs.event) != Phase.CONTINUOUS or phase(obs.matched) != Phase.CONTINUOUS:
        return "outside_session", 0
    if obs.matched - obs.event > timedelta(seconds=5):
        return "stale", 0
    if obs.status != "trading":
        return obs.status, 0
    lo, hi = plan.band
    buy = plan.side == "buy"
    price = _price(plan, obs)
    if not (lo <= obs.price_fen <= hi and lo <= price <= hi):
        return "outside_band", 0
    if (buy and price > plan.limit_fen) or (not buy and price < plan.limit_fen):
        return "outside_limit", 0
    capacity = obs.volume * PARTICIPATION_BP // (10_000 * LOT) * LOT
    return ("filled", capacity) if capacity else ("no_lot", 0)


def simulate(start: Position, plan: Scenario, tape: tuple[Print, ...]) -> Result:
    """Replay in recorded availability order. Release all remaining holds at stop."""
    if start.day != local(plan.effective).date():
        raise ValueError("请先完成对应开市日结转")
    buy = plan.side == "buy"
    if not plan.risk_passed:
        return Result("risk_denied", 0, 0, 0, 0, start, ())
    if buy and _buy_cost(plan.shares * plan.limit_fen) > start.cash_fen:
        return Result("insufficient_cash", 0, 0, 0, 0, start, ())
    if not buy and plan.shares > start.sellable:
        return Result("insufficient_sellable", 0, 0, 0, 0, start, ())

    seen: dict[int, Print] = {}
    steps: list[Step] = []
    remaining, notional, charged = plan.shares, 0, 0
    wallet = start

    def checkpoint(
        seq: int, reason: str, qty: int = 0, price: int | None = None, cost: int = 0
    ) -> None:
        reserve = remaining * plan.limit_fen
        held = reserve + fees("buy", notional + reserve) - charged if buy else 0
        blocked = 0 if buy else remaining
        free = _integer(wallet.cash_fen - held)
        available = _integer(wallet.sellable - blocked)
        steps.append(
            Step(
                seq,
                reason,
                qty,
                price,
                cost,
                wallet.cash_fen,
                free,
                held,
                available,
                blocked,
                remaining,
            )
        )

    checkpoint(0, "reserved")
    cancelled: int | None = None
    last: datetime | None = None
    for obs in tape:
        if type(obs) is not Print:
            raise ValueError("没有合成的逐笔证据")
        seq = obs.sequence
        if seq in seen:
            if seen[seq] != obs:
                raise ValueError("同一事件标识对应不同内容，停止复核")
            checkpoint(seq, "duplicate")
            continue
        seen[seq] = obs
        if last is not None and obs.matched < last:
            raise ValueError("不得将事后观测重排到已处理事件之前")
        last = obs.matched
        if obs.matched >= plan.stop and cancelled is None:
            cancelled, remaining = remaining, 0
            checkpoint(0, "released")
        reason, capacity = eligible_volume(plan, obs)
        if not remaining or not capacity:
            checkpoint(seq, reason if remaining or cancelled is not None else "complete")
            continue
        quantity = min(capacity, remaining)
        price = _price(plan, obs)
        delta = quantity * price
        next_fee = fees(plan.side, notional + delta)
        cost = next_fee - charged
        cash = wallet.cash_fen + (-delta if buy else delta) - cost
        if cash < 0:
            checkpoint(seq, "fee_shortfall")
            continue
        wallet = Position(
            start.day,
            cash,
            wallet.shares + (quantity if buy else -quantity),
            wallet.bought_today + (quantity if buy else 0),
        )
        notional += delta
        charged = next_fee
        remaining -= quantity
        checkpoint(seq, "filled", quantity, price, cost)
    if cancelled is None:
        cancelled, remaining = remaining, 0
        checkpoint(0, "released")
    outcome = "complete" if not cancelled else "unfilled" if cancelled == plan.shares else "partial"
    return Result(
        outcome, plan.shares - cancelled, cancelled, notional, charged, wallet, tuple(steps)
    )
