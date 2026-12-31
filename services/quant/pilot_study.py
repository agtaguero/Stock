"""B's fixed, fictional out-of-sample exercise. No quotes, accounts or model input.

These six event windows reproduce the *arithmetic* of the prior v3.2 example.
They do not reconstruct its archived 86 rows, its sample eligibility or its NAV.
"""

import json
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import date, datetime, time, timedelta
from fractions import Fraction
from hashlib import sha256
from math import lcm

from services.market.instruments import SHANGHAI, is_session, next_session

PROGRAM = "volume-5d/equal-events/1"
SOURCE = "B-SIX/v1"
# This is a versioned test vector. Updating a single mark or parameter requires
# explicit review of the frozen source, separately from the outcome comparison.
FROZEN_SNAPSHOT = "df8ba5f04603604ba4c201dd58aef2bbe1988b30cdb342f23b8592aadd2bff24"
POOL = ("TEST01", "TEST02", "TEST03")
COSTS = (("滑点", 80), ("佣金", 30), ("印花税", 30))
FROZEN = datetime.fromisoformat("2025-12-31T16:20:00+08:00")
CUTOFF = datetime.fromisoformat("2026-12-28T16:20:00+08:00")
HORIZON = 5
MULTIPLE = 2
REQUIRED = 6
BP = 10_000
DECISION = time(15, 20)
HYPOTHESIS = "收盘放量后持有五个交易日，六例等权扣费收益能跑赢同期基准。"
SIGNAL_RULE = "15:20 核对成交量达到前五日均量的两倍，次日开盘至第五个交易日收盘。"
BENCHMARK = "同区间等权合成基准"
FAILURE_RULE = "六例未齐或扣费后未严格跑赢基准即失败。历史练习不产生委托。"
SENSITIVITY = (0, 59, 60, 80, 140, 200)


@dataclass(frozen=True, slots=True)
class Signal:
    symbol: str
    day: date
    preceding: tuple[int, ...]
    volume: int
    published: datetime
    received: datetime
    available: datetime


@dataclass(frozen=True, slots=True)
class Window:
    key: str
    signal: Signal
    entry_day: date
    exit_day: date
    entry: int
    exit: int
    benchmark_entry: int
    benchmark_exit: int


@dataclass(frozen=True, slots=True)
class Return:
    gross: int
    cost: int
    benchmark: int

    @property
    def net(self) -> int:
        return self.gross - self.cost

    @property
    def excess(self) -> int:
        return self.net - self.benchmark


def _window(
    key: str,
    symbol: str,
    day: str,
    preceding: tuple[int, ...],
    volume: int,
    entry_day: str,
    exit_day: str,
    entry: int,
    exit: int,
    benchmark_entry: int,
    benchmark_exit: int,
) -> Window:
    close = datetime.combine(date.fromisoformat(day), time(15), SHANGHAI)
    signal = Signal(
        symbol,
        close.date(),
        preceding,
        volume,
        close,
        close + timedelta(seconds=2),
        close + timedelta(seconds=5),
    )
    return Window(
        key,
        signal,
        date.fromisoformat(entry_day),
        date.fromisoformat(exit_day),
        entry,
        exit,
        benchmark_entry,
        benchmark_exit,
    )


# The five prior close volumes are ordered from oldest to newest. All price
# observations are integer fen on the same unadjusted basis. No corporate actions.
WINDOWS = (
    _window(
        "S01",
        "TEST01",
        "2026-02-26",
        (8700, 10300, 9200, 11000, 10800),
        21100,
        "2026-02-27",
        "2026-03-05",
        5000,
        5450,
        2000,
        2116,
    ),
    _window(
        "S02",
        "TEST02",
        "2026-04-20",
        (10100, 13200, 12100, 11900, 12700),
        24000,
        "2026-04-21",
        "2026-04-27",
        2500,
        2530,
        5000,
        5220,
    ),
    _window(
        "S03",
        "TEST03",
        "2026-06-08",
        (8000, 8200, 7100, 7500, 9200),
        17700,
        "2026-06-09",
        "2026-06-15",
        4000,
        3872,
        3000,
        2970,
    ),
    _window(
        "S04",
        "TEST01",
        "2026-08-10",
        (17300, 16300, 17600, 18100, 15700),
        36000,
        "2026-08-11",
        "2026-08-17",
        3000,
        3333,
        4000,
        4312,
    ),
    _window(
        "S05",
        "TEST02",
        "2026-10-12",
        (12300, 14600, 14400, 13900, 14800),
        32000,
        "2026-10-13",
        "2026-10-19",
        4500,
        4779,
        6000,
        6300,
    ),
    _window(
        "S06",
        "TEST03",
        "2026-12-07",
        (20100, 18700, 17400, 18600, 20200),
        39100,
        "2026-12-08",
        "2026-12-14",
        2000,
        2186,
        5000,
        5400,
    ),
)


def snapshot(windows: tuple[Window, ...]) -> str:
    payload = {
        "source": SOURCE,
        "program": PROGRAM,
        "frozen": FROZEN,
        "cutoff": CUTOFF,
        "pool": POOL,
        "hypothesis": HYPOTHESIS,
        "signal": SIGNAL_RULE,
        "decision": DECISION,
        "benchmark": BENCHMARK,
        "failure": FAILURE_RULE,
        "sensitivity": SENSITIVITY,
        "holding": HORIZON,
        "multiple": MULTIPLE,
        "required": REQUIRED,
        "costs": COSTS,
        "windows": [asdict(row) for row in windows],
    }
    raw = json.dumps(payload, default=str, sort_keys=True, separators=(",", ":")).encode()
    return sha256(raw).hexdigest()


def require_fixture(windows: tuple[Window, ...]) -> None:
    if snapshot(windows) != FROZEN_SNAPSHOT:
        raise ValueError("冻结样例与登记时的快照不符")


def _screen(signal: Signal) -> None:
    # Entry and exit observations cannot enter this function.
    close = datetime.combine(signal.day, time(15), SHANGHAI)
    if not is_session(signal.day) or signal.symbol not in POOL:
        raise ValueError("信号不在冻结股票池或交易日内")
    if any(t.tzinfo is None for t in (signal.published, signal.received, signal.available)) or not (
        FROZEN
        < close
        <= signal.published
        <= signal.received
        <= signal.available
        <= datetime.combine(signal.day, DECISION, SHANGHAI)
        <= CUTOFF
    ):
        raise ValueError("资料在收盘决策时不可见")
    if (
        len(signal.preceding) != 5
        or any(type(v) is not int or v <= 0 for v in (*signal.preceding, signal.volume))
        or signal.volume * 5 < MULTIPLE * sum(signal.preceding)
    ):
        raise ValueError("缺少完整的五日基线或放量倍数不足")


def _whole(value: Fraction) -> int:
    if value.denominator != 1:
        raise ValueError("该固定算例不能无损表示为整数基点")
    return value.numerator


def validate(windows: tuple[Window, ...]) -> None:
    if (
        len(windows) != REQUIRED
        or any(not r.key.strip() for r in windows)
        or len({r.key for r in windows}) != REQUIRED
        or Counter(r.signal.symbol for r in windows) != {symbol: 2 for symbol in POOL}
    ):
        raise ValueError("需保留全部六个不同样本，三只标的各两例")
    previous = FROZEN.date()
    for row in windows:
        _screen(row.signal)
        if previous >= row.signal.day:
            raise ValueError("观察区间重叠或顺序不符")
        last = first = next_session(row.signal.day)
        for _ in range(HORIZON - 1):
            last = next_session(last)
        if first != row.entry_day or last != row.exit_day or last > CUTOFF.date():
            raise ValueError("必须用次日开盘到第五交易日收盘，且已到期")
        previous = last
        prices = (row.entry, row.exit, row.benchmark_entry, row.benchmark_exit)
        if any(type(p) is not int or p <= 0 for p in prices):
            raise ValueError("价格必须为正整数分")


def evaluate(windows: tuple[Window, ...]) -> tuple[Return, tuple[Return, ...]]:
    """Signal first, then mark each independent leg and take its equal-weight mean."""
    validate(windows)
    cost = sum(bp for _, bp in COSTS)
    returns = tuple(
        Return(
            _whole(Fraction((w.exit - w.entry) * BP, w.entry)),
            cost,
            _whole(Fraction((w.benchmark_exit - w.benchmark_entry) * BP, w.benchmark_entry)),
        )
        for w in windows
    )
    return Return(
        _whole(Fraction(sum(r.gross for r in returns), len(windows))),
        cost,
        _whole(Fraction(sum(r.benchmark for r in returns), len(windows))),
    ), returns


def replicate(windows: tuple[Window, ...]) -> Return:
    """D cross-checks cash movements using integers, without B's return calculator."""
    validate(windows)
    # A common unit divisible by all marks avoids fractional shares or fee rounding.
    unit = lcm(10_000, *(p for w in windows for p in (w.entry, w.benchmark_entry)))
    stake = len(windows) * unit
    gross = benchmark = expenses = 0
    for w in windows:
        gross += unit // w.entry * w.exit
        benchmark += unit // w.benchmark_entry * w.benchmark_exit
        expenses += (unit // 10_000) * 80  # Slippage
        expenses += (unit // 10_000) * 30  # Commission
        expenses += (unit // 10_000) * 30  # Synthetic sell-side duty

    def to_bp(amount: int) -> int:
        quotient, remainder = divmod(amount * 10_000, stake)
        if remainder:
            raise ValueError("独立复核遇到非整数基点")
        return quotient

    return Return(to_bp(gross - stake), to_bp(expenses), to_bp(benchmark - stake))


def findings(windows: tuple[Window, ...], result: Return, rows: tuple[Return, ...]) -> dict:
    samples = []
    for w, r in zip(windows, rows, strict=True):
        samples.append(
            dict(
                id=w.key,
                symbol=w.signal.symbol,
                signalDate=w.signal.day.isoformat(),
                availableAt=w.signal.available.isoformat(),
                entryDate=w.entry_day.isoformat(),
                exitDate=w.exit_day.isoformat(),
                entryFen=w.entry,
                exitFen=w.exit,
                benchmarkEntryFen=w.benchmark_entry,
                benchmarkExitFen=w.benchmark_exit,
                volumeShares=w.signal.volume,
                baseShares=_whole(Fraction(sum(w.signal.preceding), 5)),
                grossBp=r.gross,
                netBp=r.net,
                benchmarkBp=r.benchmark,
            )
        )
    return dict(
        strategyId="放量延续 · B-SIX/v1",
        symbol=POOL[0],
        hypothesis=HYPOTHESIS,
        signal=SIGNAL_RULE,
        frozenAt=FROZEN.isoformat(),
        validUntil=CUTOFF.isoformat(),
        benchmark=BENCHMARK,
        failureRule=FAILURE_RULE,
        snapshot=snapshot(windows),
        program=PROGRAM,
        universe=list(POOL),
        grossBp=result.gross,
        costBp=result.cost,
        netBp=result.net,
        benchmarkBp=result.benchmark,
        excessBp=result.excess,
        verified=replicate(windows) == result,
        status="failed" if result.excess <= 0 else "passed",
        orderCount=0,
        costs=[{"name": name, "bp": bp} for name, bp in COSTS],
        sensitivity=[
            {
                "costBp": bp,
                "netBp": result.gross - bp,
                "excessBp": result.gross - bp - result.benchmark,
            }
            for bp in SENSITIVITY
        ],
        samples=samples,
    )
