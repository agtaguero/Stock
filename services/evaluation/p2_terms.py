"""AI14. Attribute one independent M1 paper account through two handovers.

This is a fixed exercise. The seat objects are local in-process capabilities,
not a network authenticator. The evaluation only reads account checkpoints.
"""

import json
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from pathlib import Path

from services.foundation.rehearsal import ClockStore
from services.market.instruments import next_session
from services.research.pilot_teams import Seat
from services.simulation.p2_month import CAPITAL, DAYS, MARKS, STEPS, instant

BENCHMARK = "SIM-M1 / unchanged-close"
# Only the version changes. No claim about a real model name or availability.
MODELS = ("SIM-SOL/r1", "SIM-SOL/r2", "SIM-SOL/r1")
# A handover happens AFTER the given posted fact. All later facts belong to
# the next term, even when an existing order is still partly frozen.
CHANGES = {(10, "print"): 2, (16, "mark"): 3}
VIEWS = frozenset({9, 12, 17})
HORIZON = 5


@dataclass(frozen=True, slots=True, eq=False)
class Registrar:
    """May record a scheduled appointment. Cannot value positions."""


@dataclass(frozen=True, slots=True, eq=False)
class Evaluator:
    """May validate the immutable M1 tape. Has no power of appointment."""


@dataclass(frozen=True, slots=True)
class Panel:
    managers: tuple[Seat, ...]
    registrar: Registrar
    evaluator: Evaluator

    def __post_init__(self) -> None:
        if (
            type(self.registrar) is not Registrar
            or type(self.evaluator) is not Evaluator
            or type(self.managers) is not tuple
            or len(self.managers) != len(MODELS)
            or any(
                type(s) is not Seat or s.team != "B" or s.term != f"B-{i}" or s.provider != "openai"
                for i, s in enumerate(self.managers, 1)
            )
        ):
            raise ValueError("本例只接受三个分开的合成 B 队经理任期与独立考核席位")


def panel() -> Panel:
    return Panel(
        tuple(Seat("B", f"B-{i}", "openai") for i in range(1, 4)), Registrar(), Evaluator()
    )


@dataclass(frozen=True, slots=True)
class Checkpoint:
    day: int
    stage: str
    at: str
    priceFen: int | None
    cashFen: int
    shares: int
    frozenShares: int
    totalCostFen: int
    navFen: int
    cancelled: int


def _same(value: object, expected: object) -> bool:
    return type(value) is type(expected) and value == expected


def verify(entry: dict) -> Checkpoint:
    """Independently balance the 10万, zero-wait fixture without a second fill."""
    if type(entry) is not dict:
        raise ValueError("须提供 M1 原账记录")
    day, stage = entry.get("day"), entry.get("stage")
    if (
        type(day) is not int
        or type(stage) is not str
        or (day, stage) not in STEPS
        or not _same(entry.get("at"), instant(day, stage).isoformat())
    ):
        raise ValueError("收盘或交割时点不能对应原账")
    accounts = entry.get("accounts")
    if (
        type(accounts) is not list
        or len(accounts) != 5
        or any(
            type(a) is not dict or not _same(a.get("minutes"), wait)
            for a, wait in zip(accounts, (0, 1, 5, 15, 30), strict=True)
        )
    ):
        raise ValueError("缺少原账户")
    a = accounts[0]
    point, required = _standard(day, stage)
    if stage == "mark" and ("markFen" not in entry or not _same(entry["markFen"], point.priceFen)):
        raise ValueError("收盘标价缺失或不属于封存的估值序列")
    if set(a) != set(required) or any(not _same(a.get(k), v) for k, v in required.items()):
        raise ValueError("现金、股数、冻结或费用与原账不符")
    return point


def _standard(day: int, stage: str) -> tuple[Checkpoint, dict[str, object]]:
    buy, sell = day >= 9, day >= 10
    fees = (510 if buy else 0) + (714 if sell else 0)
    cash = CAPITAL - (1000 * 1000 if buy else 0) + (400 * 1050 if sell else 0) - fees
    shares = 600 if sell else 1000 if buy else 0
    frozen = 600 if (day, stage) == (10, "print") else 0
    cancelled = 600 if (day, stage) == (10, "release") else 0
    mark = stage == "mark"
    price = MARKS[day - 1] if mark else 1050 if sell else 1000
    nav = cash + shares * (price or 0)
    if shares and not price:
        raise ValueError("有持仓但没有核定的估值价")
    required: dict[str, object] = dict(
        minutes=0, cashFen=cash, shares=shares, sellable=600 if sell else 0
    )
    if mark:
        required.update(totalCostFen=fees, navFen=nav)
    else:
        required.update(
            frozenShares=frozen,
            frozenFen=0,
            remaining=frozen,
            priceFen=price,
            filled=400 if sell else 1000,
            costFen=714 if sell else 510,
            cancelled=cancelled,
            duplicates=1 if cancelled else 0,
            startSeconds=0,
            status="filled" if stage == "print" else "partial" if sell else "complete",
        )
    point = Checkpoint(
        day,
        stage,
        instant(day, stage).isoformat(),
        price,
        cash,
        shares,
        frozen,
        fees,
        nav,
        cancelled,
    )
    return point, required


def _actions() -> tuple[tuple[datetime, str, int, int], ...]:
    index = 1
    plan = []
    for day, stage in STEPS:
        at = instant(day, stage)
        plan.append((at, stage, day, index))
        following = CHANGES.get((day, stage))
        if following is not None:
            index = following
            plan.append((at + timedelta(seconds=1), "appoint", day, index))
        if stage == "mark" and day in VIEWS:
            plan.append((at + timedelta(minutes=20), "hold", day, index))
    return tuple(plan)


ACTIONS = _actions()


def _frozen(n: int) -> str:
    when, kind, day, term = ACTIONS[n - 1]
    value: dict[str, object] = dict(
        day=day,
        at=when.isoformat(),
        kind=kind,
        term=f"B-{term}",
        model=MODELS[term - 1],
        strategy="SIM-RULES / M1",
        benchmark=BENCHMARK,
    )

    if kind == "hold":
        end = DAYS[day - 1]
        for _ in range(HORIZON):
            end = next_session(end)
        value.update(due=end.isoformat(), direction="up", action="continue")
    elif kind != "appoint":
        value.update(point=asdict(_standard(day, kind)[0]))
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


class Terms(ClockStore):
    """Replay the fixed sequence into its own disposable, append-only SQLite book."""

    _name = "synthetic-terms-v1.sqlite"
    _app_id = 0x54455231
    _tables = {
        "acts": """CREATE TABLE acts(
        n INTEGER PRIMARY KEY, value TEXT NOT NULL) STRICT"""
    }

    def __init__(self, folder: Path, authority: Panel):
        if type(authority) is not Panel:
            raise ValueError("必须先分配独立席位")
        self._panel = authority
        super().__init__(folder)

    @property
    def progress(self) -> int:
        n, high = self._db.execute("SELECT count(*), coalesce(max(n),0) FROM acts").fetchone()
        if n != high or n > len(ACTIONS):
            raise ValueError("未连续保存考核记录")
        return n

    def _get(self, n: int) -> str | None:
        row = self._db.execute("SELECT value FROM acts WHERE n=?", (n,)).fetchone()
        return row[0] if row else None

    def record(
        self, n: int, actor: object, *, book: dict | None = None, benchmark: str = BENCHMARK
    ) -> None:
        if type(n) is not int or not 1 <= n <= len(ACTIONS):
            raise ValueError("未知步骤")
        when, kind, day, term = ACTIONS[n - 1]
        owner = self._panel.managers[term - 1]
        expected: object = (
            self._panel.registrar
            if kind == "appoint"
            else owner
            if kind == "hold"
            else self._panel.evaluator
        )
        if actor is not expected:
            raise PermissionError("无权代签、任命或自行记分")
        if not _same(benchmark, BENCHMARK):
            raise PermissionError("任期衔接不得更换已登记基准")
        if kind in ("appoint", "hold"):
            if book is not None:
                raise ValueError("任命与意见不能附带或修改账务")
        else:
            if type(book) is not dict:
                raise ValueError("必须从原账复核")
            point = verify(book)
            if (day, kind) != (point.day, point.stage):
                raise ValueError("原账序号不符")
        raw = _frozen(n)
        # Exact replay is allowed only for the same authorized actor and input.
        old = self._get(n)
        if old is not None:
            if raw != old:
                raise ValueError("不能改写已确认记录")
            return
        with self._at(when) as db:
            if self._get(n) == raw:
                return
            if n != self.progress + 1:
                raise ValueError("须先完成前序封存")
            # Validate the bounded prefix within the same transaction. Never
            # append a new term to a damaged book, even on another connection.
            self.records()
            db.execute("INSERT INTO acts VALUES(?,?)", (n, raw))

    def records(self) -> tuple[dict, ...]:
        rows = self._db.execute("SELECT n,value FROM acts ORDER BY n").fetchall()
        result = []
        for i, (n, raw) in enumerate(rows, 1):
            if n != i or n > len(ACTIONS) or raw != _frozen(n):
                raise ValueError("考核序列不一致")
            result.append(json.loads(raw))
        return tuple(result)
