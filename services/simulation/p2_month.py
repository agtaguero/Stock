"""An independent SIM-RULES account across the committee's twenty simulated sessions.

No links to live prices, personal databases, trading APIs, research signals or
network delivery. The five fixed paper accounts differ only in their clocks.
"""

import json
from datetime import date, datetime, time, timedelta

from services.following.delay import Start, confirmed_starts
from services.following.p2_queue import BUY, SELL, STOP, Message, Queue
from services.foundation.rehearsal import ClockStore
from services.market.instruments import SHANGHAI, is_session
from services.simulation.p2_execution import Position, Print, Scenario, simulate

DAYS = tuple(date(2027, 1, n) for n in range(1, 32) if is_session(date(2027, 1, n)))
ORDERS = {9: Message.BUY_ORDER, 10: Message.SELL_ORDER}
STEPS = tuple(
    (i, stage)
    for i in range(1, len(DAYS) + 1)
    for stage in (("print", "release", "mark") if i in ORDERS else ("mark",))
)
# Every mark is a separate, explicit input. None before the first position.
MARKS = (None,) * 8 + (1020, 1040, 1036, 1022, 1041, 1018, 1003, 998, 1010, 1016, 1033, 1040)
CAPITAL = 10_000_000
PRINT_S = 75
SIZE = 1000


def instant(day: int, stage: str) -> datetime:
    if type(day) is not int or (day, stage) not in STEPS:
        raise ValueError("未知的月度步骤")
    if stage == "mark":
        return datetime.combine(DAYS[day - 1], time(15), SHANGHAI)
    order = ORDERS[day]
    return order.end if stage == "release" else order.start + timedelta(seconds=PRINT_S)


def _opening(day: int, previous: dict | None) -> Position:
    if previous is None:
        return Position(DAYS[0], CAPITAL)
    return Position(
        DAYS[day - 2],
        previous["cashFen"],
        previous["shares"],
        previous["shares"] - previous["sellable"],
    ).roll(DAYS[day - 1])


def _balance(p: Position) -> dict:
    return {"cashFen": p.cash_fen, "shares": p.shares, "sellable": p.sellable}


def _leg(day: int, p: Position, start: Start, release: bool) -> dict:
    order = ORDERS[day]
    buying = day == 9
    ready = start.start_s
    row = {
        "minutes": start.minutes,
        "startSeconds": ready,
        **_balance(p),
        "frozenFen": 0,
        "frozenShares": 0,
        "filled": 0,
        "costFen": 0,
        "cancelled": 0,
        "priceFen": None,
        "remaining": 0,
        "duplicates": 0,
    }
    if ready is None:
        return dict(row, status="unconfirmed")
    if not buying and p.sellable < SIZE:
        return dict(row, status="no_position")
    if not release and ready > PRINT_S:
        return dict(row, status="waiting")
    if ready >= STOP:
        return dict(row, status="expired")
    activation = order.start + timedelta(seconds=ready)
    sealed = datetime.combine(DAYS[day - 2], time(15, 20), SHANGHAI)
    t = instant(day, "print")
    price = 1000 if buying else 1050
    plan = Scenario(
        "buy" if buying else "sell",
        SIZE,
        price,
        (900, 1100),
        0,
        sealed,
        activation - timedelta(seconds=1),
        activation,
        order.end,
        True,
    )
    event = Print(1, t, t, t, t, t, price, 10000 if buying else 4000)
    result = simulate(p, plan, (event,) if buying or not release else (event, event))
    # The engine also computes the final release. At the print expose only
    # the balances and holds already established by that single observation.
    if not release:
        point = result.steps[1]
        return dict(
            row,
            status=point.reason,
            cashFen=point.cash_fen,
            shares=p.shares + (point.filled if buying else -point.filled),
            sellable=point.sellable + point.frozen_shares,
            filled=point.filled,
            priceFen=point.price_fen,
            costFen=point.fee_fen,
            remaining=point.remaining,
            frozenFen=point.frozen_fen,
            frozenShares=point.frozen_shares,
        )
    row.update(_balance(result.end))
    return dict(
        row,
        status=result.reason,
        filled=result.filled,
        priceFen=price if result.filled else None,
        costFen=result.fees_fen,
        cancelled=result.cancelled,
        duplicates=sum(x.reason == "duplicate" for x in result.steps),
    )


class Ledger(ClockStore):
    """Immutable checkpoints. The two execution legs are never driven by a committee vote."""

    _name = "synthetic-settlement-v1.sqlite"
    _app_id = 0x50534D31
    _tables = {
        "book": """CREATE TABLE book(n INTEGER PRIMARY KEY CHECK(n BETWEEN 1 AND 24),
               value TEXT NOT NULL) STRICT"""
    }

    def _read(self, n: int) -> dict | None:
        row = self._db.execute("SELECT value FROM book WHERE n=?", (n,)).fetchone()
        return json.loads(row[0]) if row else None

    def _required(self, day: int, stage: str) -> dict:
        result = self._read(STEPS.index((day, stage)) + 1)
        if result is None:
            raise PermissionError("缺少前序月度记录")
        return result

    @property
    def progress(self) -> int:
        count, last = self._db.execute("SELECT count(*),coalesce(max(n),0) FROM book").fetchone()
        if count != last:
            raise ValueError("月度账本不连续")
        return count

    def step(self, day: int, stage: str, queue: Queue) -> dict:
        when = instant(day, stage)
        n = STEPS.index((day, stage)) + 1
        record = self._read(n)
        if record is not None:
            return record
        with self._at(when) as db:
            repeat = self._read(n)
            if repeat is not None:
                return repeat
            if n != self.progress + 1 or DAYS[8:10] != (BUY, SELL):
                raise ValueError("须按已登记的交易日和顺序核账")
            prior = self._required(day - 1, "mark")["accounts"] if day > 1 else [None] * 5
            positions = [_opening(day, p) for p in prior]
            result = {"day": day, "stage": stage, "at": when.isoformat()}
            if stage == "mark":
                result.update(self._mark(day, positions, prior))
            else:
                result.update(self._trade(day, positions, stage, when, queue))
            db.execute(
                "INSERT INTO book VALUES(?,?)",
                (n, json.dumps(result, sort_keys=True, separators=(",", ":"))),
            )
            return result

    def _trade(
        self, day: int, positions: list[Position], stage: str, when: datetime, queue: Queue
    ) -> dict:
        releasing = stage == "release"
        earlier = self._required(day, "print") if releasing else None
        # A late receipt may document what happened, but cannot create a fill at an old print.
        if earlier is None:
            mobile, mail = queue.confirmations(ORDERS[day], known_by=when)
            starts = confirmed_starts(mobile, mail)
            phone = mobile.delivered if mobile else None
            email = mail.delivered if mail else None
        else:
            phone, email = earlier["phone"], earlier["email"]
            # A checkpoint already binds the proof available at the print.
            # Delivery alone would backdate it. Never read newer evidence at release.
            starts = tuple(
                Start(row["minutes"], row["startSeconds"]) for row in earlier["accounts"]
            )
        accounts = [_leg(day, p, s, releasing) for p, s in zip(positions, starts, strict=True)]
        if earlier is not None:
            for before, after in zip(earlier["accounts"], accounts, strict=True):
                if any(
                    before[k] != after[k]
                    for k in (
                        "minutes",
                        "startSeconds",
                        "cashFen",
                        "shares",
                        "sellable",
                        "filled",
                        "costFen",
                        "priceFen",
                    )
                ):
                    raise ValueError("重复回报或解除冻结改变了已记账结果")
        return {"phone": phone, "email": email, "accounts": accounts}

    def _mark(self, day: int, positions: list[Position], prior: list) -> dict:
        mark = MARKS[day - 1]
        trades = self._required(day, "release")["accounts"] if day in ORDERS else [None] * 5
        accounts = []
        for minute, p, old, leg in zip((0, 1, 5, 15, 30), positions, prior, trades, strict=True):
            cost = old["totalCostFen"] if old else 0
            if leg:
                p = Position(p.day, leg["cashFen"], leg["shares"], leg["shares"] - leg["sellable"])
                cost += leg["costFen"]
            nav = p.cash_fen if not p.shares else p.value(mark) if mark is not None else None
            accounts.append({"minutes": minute, **_balance(p), "totalCostFen": cost, "navFen": nav})
        return {"markFen": mark, "accounts": accounts}

    def report(self) -> list[dict]:
        if self.progress != len(STEPS):
            raise PermissionError("月度资料尚不完整")
        return [self._required(day, stage) for day, stage in STEPS]
