"""Deterministic fictional exchange tape. Prices and amounts are integer fen.

All derived views consume this one sequence of prints. A trade's exchange
timestamp and the time it became visible to the client are separate.
"""

import sys
from bisect import bisect_right
from dataclasses import dataclass
from datetime import date, timedelta
from functools import cache
from itertools import pairwise
from math import exp
from random import Random
from typing import NamedTuple

from .instruments import CLOSE, DEMO_DAY, ENDS, OPEN, STARTS, is_session


class Listing(NamedTuple):
    symbol: str
    name: str
    previous: int
    at_1033: int
    at_1432: int
    closing: int
    industry: str
    product: str
    seed: int

    # These limits apply only to the fictional ordinary stocks in this tape.
    @property
    def upper(self) -> int:
        return (self.previous * 110 + 50) // 100

    @property
    def lower(self) -> int:
        return (self.previous * 90 + 50) // 100


# Stock 4.1.1 design checkpoints. These identifiers are deliberately not
# exchange tickers. The catalog order differs from the four-stock walk-through.
STOCKS = (
    Listing(
        "DEMO01", "澄远动力", 3490, 3537, 3558, 3570, "电力设备", "储能变流器和电池控制系统", 7
    ),
    Listing("DEMO02", "松云材料", 2315, 2320, 2363, 2354, "基础化工", "功能薄膜和电子材料", 21),
    Listing(
        "DEMO03", "白杉光学", 3086, 3099, 3127, 3124, "光学光电子", "工业相机镜头和精密光学元件", 33
    ),
    Listing("DEMO05", "青禾制造", 4250, 4272, 4285, 4286, "机械设备", "自动化装配设备", 45),
    Listing("DEMO06", "云桥电力", 783, 785, 787, 788, "公用事业", "水电与分布式发电", 58),
    Listing("DEMO07", "南埔航运", 1241, 1238, 1248, 1247, "交通运输", "沿海集装箱运输", 63),
    Listing("DEMO08", "衡岳仪器", 6620, 6614, 6630, 6635, "仪器仪表", "工业测量设备与检测服务", 71),
    Listing("DEMO04", "北榆食品", 1508, 1512, 1502, 1506, "食品饮料", "谷物食品和调味品", 86),
    Listing("DEMO09", "临汀软件", 4872, 4890, 4866, 4850, "软件服务", "工业数据管理软件", 92),
    Listing("DEMO10", "海川精工", 5652, 5656, 5641, 5620, "机械设备", "精密轴承和传动部件", 101),
    Listing("DEMO11", "远舟医药", 2855, 2859, 2839, 2832, "医药生物", "药物制剂与研发服务", 119),
    Listing("DEMO12", "栖川新材", 1966, 1969, 1949, 1939, "新材料", "工程塑料和复合材料", 127),
    Listing("DEMO13", "晨屿科技", 1840, 1836, 1815, 1806, "半导体", "传感器和信号处理芯片", 133),
)
INDICES = (
    Listing("INDEX01", "上证指数", 393321, 394186, 394816, 395091, "指数", "", 304),
    Listing("INDEX02", "深证成指", 1320584, 1324018, 1328640, 1327187, "指数", "", 305),
    Listing("INDEX03", "创业板指", 311021, 311239, 310275, 309839, "指数", "", 306),
)
BY_SYMBOL = {s.symbol: s for s in STOCKS}
MAIN = STOCKS[0]
DAYS = tuple(
    d
    for i in range((DEMO_DAY - date(2025, 1, 1)).days + 1)
    if is_session(d := date(2025, 1, 1) + timedelta(days=i))
)


class Print(NamedTuple):
    second: int
    visible: int
    price: int
    shares: int


@dataclass(frozen=True, slots=True)
class Candle:
    day: date
    second: int
    opening: int
    high: int
    low: int
    close: int
    shares: int
    amount: int
    complete: bool = True


def combine(bars: list[Candle] | tuple[Candle, ...], *, complete: bool) -> Candle:
    return Candle(
        bars[0].day,
        bars[0].second,
        bars[0].opening,
        max(b.high for b in bars),
        min(b.low for b in bars),
        bars[-1].close,
        sum(b.shares for b in bars),
        sum(b.amount for b in bars),
        complete,
    )


def _curve(anchors: dict[int, int], rng: Random, noise: float) -> list[int]:
    """Join the fixed checkpoints with a bounded random walk bridge."""
    values = [0] * (max(anchors) + 1)
    for (left, p0), (right, p1) in pairwise(sorted(anchors.items())):
        points = [0.0]
        for _ in range(right - left):
            points.append(points[-1] + rng.uniform(-noise, noise))
        for j, v in enumerate(points):
            values[left + j] = round(p0 + v + (p1 - p0 - points[-1]) * j / (right - left))
    return values


def _prices(s: Listing) -> list[int]:
    if s == MAIN:
        anchors = {
            0: 3492,
            4: 3484,
            9: 3472,
            16: 3490,
            24: 3502,
            34: 3498,
            44: 3510,
            52: 3513,
            57: 3521,
            62: 3537,
            66: 3546,
            72: 3552,
            80: 3570,
            88: 3565,
            100: 3562,
            110: 3564,
            119: 3552,
            126: 3560,
            134: 3570,
            145: 3582,
            150: 3574,
            160: 3566,
            170: 3560,
            181: 3542,
            190: 3550,
            200: 3556,
            211: 3558,
            212: 3558,
            222: 3564,
            230: 3566,
            237: 3570,
        }
        path = _curve(anchors, Random(s.seed), 2.75)
        return [
            max(3472, min(3536 if i < 62 else 3581 if i < 145 else 3582, p))
            for i, p in enumerate(path)
        ]
    rng = Random(s.seed)
    amplitude = s.previous * (0.0015 if s in INDICES else 0.0055)
    anchors = {
        i: round(
            s.previous + (s.closing - s.previous) * i / 237 + rng.uniform(-amplitude, amplitude)
        )
        for i in range(0, 237, 30)
    }
    anchors.update({62: s.at_1033, 211: s.at_1432, 212: s.at_1432, 237: s.closing})
    if s.symbol == "DEMO03":
        anchors[188] = anchors[189] = 3120  # 14:09 fictional limit fill
    if s.symbol == "DEMO13":
        # A walk-through for one-sided depth and range changes. All fixed
        # 10:33, 14:32 and closing prices remain as in the design.
        anchors.update(
            {
                78: 1882,
                90: 1915,
                100: 1983,
                109: s.upper,
                110: s.upper,
                111: s.upper,
                112: s.upper,
                119: 2005,
                120: 2001,
                135: 1946,
                150: 1916,
                180: 1864,
            }
        )
    return _curve(anchors, rng, amplitude * 0.16)


def _apportion(weights: list[float], total: int) -> list[int]:
    """Positive lot counts whose sum is exactly the specified daily volume."""
    per_weight = (total - len(weights)) / sum(weights)
    result = []
    used = 0
    cumulative = 0.0
    for w in weights:
        cumulative += w * per_weight
        rounded = round(cumulative)
        result.append(1 + rounded - used)
        used = rounded
    return result


def _weights(seed: int, *, spike: bool = False) -> list[float]:
    rng = Random(seed)
    return [
        (
            0.62
            + 1.7 * exp(-i / 11)
            + 0.5 * exp(-(237 - i) / 9)
            + (
                4.6 * exp(-(((i - 62) / 4.5) ** 2)) + 1.3 * exp(-(((i - 78) / 12) ** 2))
                if spike
                else 0
            )
        )
        * rng.uniform(0.55, 1.45)
        for i in range(len(STARTS))
    ]


def _lots(s: Listing) -> list[int]:
    w = _weights(s.seed + 500, spike=s == MAIN)
    if s == MAIN:
        w[55:62] = [x * 1.15 for x in w[55:62]]
        return [
            *_apportion(w[:62], 75321 - 5642),
            5642,
            *_apportion(w[63:212], 222316 - 75321 - 450),
            1100,
            *_apportion(w[213:], 32170),
        ]
    return _apportion(w, 110000 + s.seed * 681)


def _prints(
    i: int, start: int, end: int, lots: int, rng: Random, *, main: bool
) -> tuple[Print, ...]:
    t = STARTS[i]
    if i == 237:
        return (Print(CLOSE, CLOSE, end, lots * 100),)
    if main and i == 62:
        offsets = (2, 11, 17, 25, 32, 39, 46, 52, 57, 59, 60)
        sizes = (420, 642, 715, 449, 773, 539, 450, 417, 863, 330, 44)
    elif main and i == 212:
        offsets = (2, 5, 8, 16, 29, 38, 48, 53, 58)
        sizes = (56, 42, 352, 80, 93, 161, 74, 152, 90)
    else:
        offsets = (0 if i == 0 else 2, 8, 15, 23, 32, 42, 49, 55, 59)
        sizes = tuple(_apportion([rng.uniform(0.1, 1.5) for _ in offsets], lots))
    assert sum(sizes) == lots
    ticks = []
    for j, (delta, qty) in enumerate(zip(offsets, sizes, strict=True)):
        price = round(start + (end - start) * j / (len(sizes) - 1))
        if 0 < j < len(sizes) - 1:
            price += rng.choice((-1, 0, 0, 0, 1))
        if i == 212 and j < 2:
            price = start
        if main:
            price = max(
                3472, min(3536 if i < 62 else 3537 if i == 62 else 3581 if i < 145 else 3582, price)
            )
            if i == 212 and j < 3:
                price = (3558, 3557, 3558)[j]
        ticks.append(Print(t + min(delta, 59), t + delta, price, qty * 100))
    return tuple(ticks)


def _bar(i: int, ticks: tuple[Print, ...], complete: bool) -> Candle:
    return Candle(
        DEMO_DAY,
        STARTS[i],
        ticks[0].price,
        max(t.price for t in ticks),
        min(t.price for t in ticks),
        ticks[-1].price,
        sum(t.shares for t in ticks),
        sum(t.price * t.shares for t in ticks),
        complete,
    )


@cache
def _tape(s: Listing) -> tuple[tuple[Candle, ...], tuple[tuple[Print, ...], ...]]:
    if getattr(sys, "frozen", False):
        from .tape_pack import bundled

        return bundled(s)
    return _generate_tape(s)


def _generate_tape(s: Listing) -> tuple[tuple[Candle, ...], tuple[tuple[Print, ...], ...]]:
    prices = _prices(s)
    lots = _lots(s)
    rng = Random(s.seed + 800)
    ticks = tuple(
        _prints(i, prices[max(i - 1, 0)], price, lots[i], rng, main=s == MAIN)
        for i, price in enumerate(prices)
    )
    if s.symbol == "DEMO13":
        # No fill can occur outside the band. A flat limit interval has
        # neither random ticks above the limit nor an invented ask.
        ticks = tuple(
            tuple(
                t._replace(price=s.upper if 110 <= i <= 112 else min(t.price, s.upper)) for t in row
            )
            for i, row in enumerate(ticks)
        )
    return tuple(_bar(i, row, True) for i, row in enumerate(ticks)), ticks


@cache
def _quote_boundaries() -> tuple[int, ...]:
    # A partial minute becomes final at its end. Delayed prints count at
    # receipt time, even when several instruments update simultaneously.
    changes = {OPEN, *ENDS}
    for stock in (*STOCKS, *INDICES):
        _, ticks = _tape(stock)
        changes.update(trade.visible for batch in ticks for trade in batch)
    return tuple(sorted(changes))


def quote_revision(second: int) -> int:
    """Latest possible change to the watchlist on this immutable demo tape."""
    if second < OPEN:
        raise ValueError("尚未开盘")
    times = _quote_boundaries()
    return times[bisect_right(times, second) - 1]


def visible(s: Listing, second: int) -> tuple[list[Candle], tuple[Print, ...]]:
    """Cut the forming candle at receipt time, excluding future extrema and volume."""
    bars, ticks = _tape(s)
    n = bisect_right(ENDS, second)
    done = list(bars[:n])
    recent = tuple(t for batch in ticks[max(0, n - 3) : n] for t in batch)
    if n < len(bars) and second >= STARTS[n]:
        partial = tuple(t for t in ticks[n] if t.visible <= second)
        if partial:
            done.append(_bar(n, partial, False))
            recent += partial
    return done, recent[-10:]


@cache
def past_days(s: Listing) -> tuple[Candle, ...]:
    rng = Random(s.seed + 4000)
    n = len(DAYS) - 1
    anchors = {i: round(s.previous * rng.uniform(0.78, 1.17)) for i in range(0, n - 15, 40)}
    anchors[n - 1] = s.previous
    if s == MAIN:
        anchors = {i: p for i, p in anchors.items() if i < n - 90}
        anchors.update(
            {
                n - 77 + i: p
                for i, p in [
                    (0, 2842),
                    (9, 2910),
                    (17, 3050),
                    (24, 3310),
                    (29, 3462),
                    (35, 3340),
                    (39, 3296),
                    (46, 3450),
                    (50, 3534),
                    (55, 3412),
                    (60, 3218),
                    (64, 3270),
                    (70, 3386),
                    (74, 3442),
                    (76, 3490),
                ]
            }
        )
    prices = _curve(anchors, rng, s.previous * 0.017)
    result = []
    for i, p in enumerate(prices):
        opening = round(prices[max(0, i - 1)] * rng.uniform(0.994, 1.006))
        high = max(opening, p) + rng.randint(2, round(p * 0.014))
        low = min(opening, p) - rng.randint(2, round(p * 0.014))
        shares = rng.randint(125000, 295000) * 100
        result.append(
            Candle(
                DAYS[i],
                OPEN,
                opening,
                high,
                low,
                p,
                shares,
                shares * ((opening + high + low + p) // 4),
            )
        )
    return tuple(result)


@cache
def past_minutes(s: Listing, day: date) -> tuple[Candle, ...]:
    """Intraday fixture has the same OHLC and share count as its daily record."""
    j = DAYS.index(day)
    bar = past_days(s)[j]
    seed = s.seed + day.toordinal()
    rng = Random(seed)
    extremes = (bar.low, bar.high) if bar.close > bar.opening else (bar.high, bar.low)
    prices = _curve(
        {
            0: bar.opening,
            rng.randint(21, 80): extremes[0],
            rng.randint(147, 204): extremes[1],
            237: bar.close,
        },
        rng,
        bar.opening * 0.0009,
    )
    lots = _apportion(_weights(seed), bar.shares // 100)
    if s == MAIN and 1 <= len(DAYS) - 1 - j <= 20:
        # Paired symmetric deviations yield 700 lots over the previous 20 sessions.
        target = 700 + ((len(DAYS) - 1 - j) * 2 - 21) * 9
        lots[-1] += lots[62] - target
        lots[62] = target
    result = []
    p = bar.opening
    for i, price in enumerate(prices):
        close = max(bar.low, min(bar.high, price))
        qty = lots[i] * 100
        result.append(
            Candle(
                day, STARTS[i], p, max(p, close), min(p, close), close, qty, (p + close) * qty // 2
            )
        )
        p = close
    return tuple(result)
