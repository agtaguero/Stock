"""B-ROLL/1 applies two frozen synthetic extensions after B-POOL has no open orders."""

from dataclasses import asdict, dataclass
from datetime import timedelta
from functools import lru_cache

from services.following.p2_batches import (
    BUY,
    CONNECT,
    GRANTS,
    SELL,
    Batch,
    Decision,
    Fill,
    batches,
    decide,
)
from services.market.instruments import is_session, next_session

from .p2_cases import BUY_DAY, CAPITALS, SELL_DAY, clock, observation
from .p2_cohort import CHANNELS, WAITS, Channel
from .p2_execution import Position, Scenario, lots_for, simulate
from .p2_shared import Tie, replay

# Sequence, event seconds, known seconds, price fen, incremental volume.
BUYS = (
    (1, 20, 21, 1000, 1000),
    (2, 45, 46, 1002, 1000),
    (3, 80, 81, 1001, 1000),
    (4, 106, 107, 1003, 1000),
    (4, 106, 107, 1003, 1000),
    (5, 134, 135, 1000, 20000),
)
SELLS = ((1, 80, 81, 1008, 1000), (2, 360, 361, 1006, 1000), (3, 1499, 1500, 1010, 20000))


@dataclass(frozen=True, slots=True)
class Opening:
    cash: int
    past_fees: int
    original: tuple[int, ...]
    added: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class Part:
    decision: Decision
    result: str
    requested: int
    filled: int
    pending: int
    released: int
    gross: int
    fees: int
    end: Position
    ticks: tuple[Fill, ...]
    # Time, reason, cash, frozen cash, sellable, frozen shares, remaining.
    ledger: tuple[tuple[int, str, int, int, int, int, int], ...]

    def report(self) -> dict:
        return dict(
            decision=asdict(self.decision),
            result=self.result,
            requested=self.requested,
            filled=self.filled,
            pending=self.pending,
            released=self.released,
            gross=self.gross,
            fees=self.fees,
            cash=self.end.cash_fen,
            position=self.end.shares,
            sellable=self.end.sellable,
            ticks=[(x.available, x.quantity, x.price, x.fee) for x in self.ticks],
            ledger=self.ledger,
        )


@dataclass(frozen=True, slots=True)
class Record:
    opening: Opening
    first: Part
    overnight: tuple[int, ...]
    second: Part

    def report(self) -> dict:
        return dict(
            opening=asdict(self.opening),
            first=self.first.report(),
            overnight=self.overnight,
            second=self.second.report(),
            contribution=self.second.end.value(1000) - self.opening.cash,
            paid=self.first.fees + self.second.fees,
        )


@lru_cache(maxsize=104)
def _prior(capital: int, wait: int, channel: Channel, tie: Tie) -> Opening:
    before = replay(capital, wait, channel, tie)["rows"][-2]
    cash, frozen, available, fees = before["money"]
    if (
        before["at"] >= 19440
        or frozen
        or cash != available
        or any(before["remaining"])
        or any(
            reserved or n - today != sellable for n, today, reserved, sellable in before["stocks"]
        )
    ):
        raise ValueError("原账户尚未解除占用")
    return Opening(
        cash, fees, tuple(s[0] for s in before["stocks"]), tuple(s[1] for s in before["stocks"])
    )


@lru_cache(maxsize=512)
def _part(wallet: Position, size: int, decision: Decision) -> Part:
    if decision.reason != "ready":
        return Part(decision, decision.reason, size, 0, 0, 0, 0, 0, wallet, (), ())
    buy = wallet.day == BUY_DAY
    cutoff, stop = (90, 135) if buy else (361, 1500)
    at = decision.at
    if at is None or not 0 <= at < cutoff:
        raise ValueError("申请已失效")
    base = BUY if buy else SELL
    if base.date() != wallet.day or base != clock(wallet.day, 19440 if buy else 0):
        raise ValueError("计划日期与结转不一致")
    plan = Scenario(
        "buy" if buy else "sell",
        size,
        1010 if buy else 990,
        (900, 1100),
        1,
        base,
        base,
        base + timedelta(seconds=at),
        base + timedelta(seconds=stop),
        True,
    )
    exchange = BUYS if buy else SELLS
    tape = tuple(
        observation(wallet.day, seq, (19440 if buy else 0) + t, price, volume, delay=seen - t)
        for seq, t, seen, price, volume in exchange
    )
    result = simulate(wallet, plan, tape)
    times = {seq: seen for seq, _, seen, _, _ in exchange}
    fills = []
    log = []
    for step in result.steps:
        when = times[step.sequence] if step.sequence else at if step.reason == "reserved" else stop
        if step.filled:
            if step.price_fen is None:
                raise ValueError("缺少成交价格")
            fills.append(Fill(when, step.filled, step.price_fen, step.fee_fen))
        log.append(
            (
                # Old observations were examined at activation, never before the freeze.
                max(when, at),
                step.reason,
                step.cash_fen,
                step.frozen_fen,
                step.sellable,
                step.frozen_shares,
                step.remaining,
            )
        )
    if log and (log[-1][3] or log[-1][5] or log[-1][6]):
        raise ValueError("仍有未释放的委托")
    pending = sum(t.quantity for t in fills if buy and cutoff <= t.available < stop)
    return Part(
        decision,
        result.reason,
        size,
        result.filled,
        pending,
        result.cancelled,
        result.notional_fen,
        result.fees_fen,
        result.end,
        tuple(fills),
        tuple(log),
    )


def _run(opening: Opening, capital: int, first: Decision, second: Decision) -> Record:
    if (
        next_session(BUY_DAY) != SELL_DAY
        or SELL_DAY != SELL.date()
        or SELL_DAY - BUY_DAY != timedelta(days=4)
        or any(is_session(BUY_DAY + timedelta(days=i)) for i in (1, 2, 3))
    ):
        raise ValueError("必须使用固定结转日，不在休市日解锁")
    buy = _part(Position(BUY_DAY, opening.cash), lots_for(capital * 5, 1010), first)
    rolled = buy.end.roll(SELL_DAY)
    carried = tuple(
        Position(BUY_DAY, 0, n, bought).roll(SELL_DAY).sellable
        for n, bought in zip(opening.original, opening.added, strict=True)
    )
    sell = _part(rolled, 200, second)
    if (
        buy.end.sellable != 0
        or rolled.sellable != buy.filled
        or sell.end.shares != buy.filled - sell.filled
        or opening.cash - buy.gross + sell.gross - buy.fees - sell.fees != sell.end.cash_fen
    ):
        raise ValueError("跨日持仓或现金不守恒")
    return Record(opening, buy, (*carried, rolled.sellable), sell)


def _valid(capital: int, tie: Tie) -> None:
    if (
        type(capital) is not int
        or capital not in CAPITALS
        or type(tie) is not str
        or tie not in ("A1", "B1")
    ):
        raise ValueError("无效的登记本金或申请顺序")


@lru_cache(maxsize=8)
def _team(capital: int, tie: Tie) -> tuple[Record, tuple[Batch, ...]]:
    original = Decision("ready", "source", 0)
    case = _run(_prior(capital, 0, "both", tie), capital, original, original)
    events = batches("E1", case.first.requested, 0, case.first.ticks) + batches(
        "E2", case.second.requested, case.first.end.shares, case.second.ticks
    )
    return case, events


def team(capital: int, tie: Tie) -> tuple[Record, tuple[Batch, ...]]:
    _valid(capital, tie)
    return _team(capital, tie)


def observe(capital: int, wait: int, channel: Channel, tie: Tie, link: str, renewed: str) -> Record:
    source, events = team(capital, tie)
    if (
        type(wait) is not int
        or wait not in WAITS
        or type(channel) is not str
        or channel not in CHANNELS
        or wait == 0
        and channel != "both"
        or type(link) is not str
        or link not in CONNECT
        or type(renewed) is not str
        or renewed not in GRANTS
    ):
        raise ValueError("无效的交接情景或观察方式")
    if not wait:
        return source
    first, second = (
        decide(b, link, renewed, channel, wait) for b in events if b.key in ("E1.1", "E2.1")
    )
    return _run(_prior(capital, wait, channel, tie), capital, first, second)
