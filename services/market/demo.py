"""Read-only market API for the explicitly selected 2026-12-29 demo.

The demonstration contains no personal watchlist, live prices, real orders
or model calls. The caller must keep this dataset separate from other sources.
"""

import json
from datetime import date, datetime, timedelta
from decimal import Decimal
from functools import lru_cache
from itertools import groupby
from pathlib import Path
from typing import Any

from .fixture import (
    BY_SYMBOL,
    DAYS,
    INDICES,
    MAIN,
    STOCKS,
    Candle,
    Listing,
    Print,
    combine,
    past_days,
    past_minutes,
    visible,
)
from .fundamentals import YI_FEN, Timing, lookup, quarterly
from .instruments import CLOSE, DEMO_DAY, SHANGHAI, hhmmss, replay_second
from .quality import Quantity

type Json = dict[str, Any]
PERIODS = ("1d", "5d", "day", "week", "month")


@lru_cache(maxsize=256)
def _sample_points(length: int) -> tuple[int, ...]:
    # Only share the positions. Prices still come from this exact observation.
    n = min(36, length)
    return tuple(round(i * (length - 1) / max(n - 1, 1)) for i in range(n))


def _quote(stock: Listing, minutes: list[Candle], trade: Print) -> Json:
    indexes = _sample_points(len(minutes))
    return dict(
        symbol=stock.symbol,
        name=stock.name,
        price=trade.price / 100,
        prevClose=stock.previous / 100,
        spark=[minutes[i].close / 100 for i in indexes],
        time=hhmmss(trade.second),
    )


def _list(catalog: tuple[Listing, ...], at: str) -> list[Json]:
    now = replay_second(at)
    results = []
    for stock in catalog:
        bars, ticks = visible(stock, now)
        results.append(_quote(stock, bars, ticks[-1]))
    return results


def quotes(at: str) -> list[Json]:
    return _list(STOCKS, at)


def indices(at: str) -> list[Json]:
    return _list(INDICES, at)


def _bar(b: Candle, average: float) -> Json:
    return dict(
        time=f"{b.day.isoformat()} {hhmmss(b.second)}",
        open=b.opening / 100,
        high=b.high / 100,
        low=b.low / 100,
        close=b.close / 100,
        volume=b.shares,
        average=average,
        complete=b.complete,
    )


def _intraday(rows: tuple[Candle, ...] | list[Candle], skip: int) -> list[Json]:
    # An update still needs the full cumulative VWAP, but only the selected
    # suffix is converted to chart points. Each trading day resets the VWAP.
    amount = volume = 0
    result = []
    for i, row in enumerate(rows):
        amount += row.amount
        volume += row.shares
        if i >= skip:
            result.append(_bar(row, round(amount / volume / 100, 4)))
    return result


@lru_cache(maxsize=32)
def _prior_intervals(stock: Listing, period: str) -> tuple[tuple[Candle, ...], tuple[Candle, ...]]:
    # Only immutable, prior-day inputs are shared. Never cache a partial
    # current session: a later cursor must not change an earlier observation.
    def bucket(day: date) -> tuple[int, ...]:
        return day.isocalendar()[:2] if period == "week" else (day.year, day.month)

    completed: list[Candle] = []
    pending: tuple[Candle, ...] = ()
    for key, items in groupby(past_days(stock), key=lambda bar: bucket(bar.day)):
        if key == bucket(DEMO_DAY):
            pending = tuple(items)
        else:
            completed.append(combine(tuple(items), complete=True))
    return tuple(completed), pending


def _series(
    stock: Listing, period: str, minutes: list[Candle], today: Candle, incremental: bool
) -> Json:
    def output(total: int, bars: list[Json]) -> Json:
        if incremental:
            return dict(period=period, total=total, recent=bars)
        return dict(bars=bars)

    if period in ("1d", "5d"):
        prior = [past_minutes(stock, day) for day in DAYS[-5:-1]] if period == "5d" else []
        total = sum(map(len, prior)) + len(minutes)
        skip = max(0, total - 2) if incremental else 0
        bars = []
        for session in (*prior, minutes):
            if skip < len(session):
                bars.extend(_intraday(session, skip))
            skip = max(0, skip - len(session))
        return output(total, bars)
    if stock.symbol == "DEMO02":
        return output(0, [])  # No licensed daily series for this demo example.
    if period == "day":
        previous = past_days(stock)
    else:
        previous, pending = _prior_intervals(stock, period)
        # Tue 29 Dec 2026 is neither the last session of its week nor month.
        today = combine((*pending, today), complete=False)
    selected = (*previous[-1:], today) if incremental else (*previous, today)
    return output(len(previous) + 1, [_bar(c, c.close / 100) for c in selected])


def _trades(ticks: tuple[Print, ...]) -> list[Json]:
    items = []
    for i in range(len(ticks) - 1, max(-1, len(ticks) - 10), -1):
        t = ticks[i]
        prev = ticks[i - 1].price if i else t.price
        side = "buy" if t.price > prev else "sell" if t.price < prev else "neutral"
        items.append(dict(time=hhmmss(t.second), price=t.price / 100, volume=t.shares, side=side))
    return items


def _depth(stock: Listing, tick: Print, ask: bool) -> list[Json]:
    levels = (1172, 133, 958, 1073, 183) if ask else (863, 255, 1662, 115, 1052)
    adjustment = (stock.seed - 7) * 37 + tick.second - 52328
    return [
        dict(
            price=(tick.price + (i + 1 if ask else -i)) / 100,
            volume=Quantity(
                1 + (n - 1 + adjustment * (i + 1)) % 1700, "手", shares_per_lot=100
            ).shares,
        )
        for i, n in enumerate(levels)
        if stock.lower <= tick.price + (i + 1 if ask else -i) <= stock.upper
    ]


# The first timestamp is the earliest permissible display time, not a label
# inferred from later outcomes. In particular, there is no historical marker
# at 10:32 for a volume anomaly which has not yet been observed.
_EVENTS = {
    "DEMO05": (),
    "DEMO01": (
        (
            "2026-12-24 16:12:00",
            "announcement",
            "公告：签下 3.2 亿元订单",
            "演示公告第 2 页。合同已签署，收入确认时点待核。",
        ),
        (
            "2026-12-29 10:33:00",
            "alert",
            "一分钟成交放大到平时的 8 倍",
            "10:32 这一分钟共 5,642 手，过去 20 个交易日同分钟均为 700 手。",
        ),
        ("2026-12-29 10:33:01", "alert", "提醒送到总监", "量价扫描已送达，尚未分派。"),
        (
            "2026-12-29 10:33:05",
            "research",
            "派给 A、B",
            "A 队核实订单，B 队查找相似放量。两队尚未开始。",
        ),
        ("2026-12-29 10:34:08", "research", "A、B 开始研究", "A 队读订单公告，B 队验证放量延续。"),
        ("2026-12-29 14:24:00", "research", "C 开始研究", "独立核实价格变化与订单之间的关系。"),
        (
            "2026-12-29 15:20:00",
            "research",
            "B 队策略未过线",
            "放量延续 v3.2 扣费后 4.2%，基准 5.0%。",
        ),
        ("2026-12-29 16:20:00", "research", "总监决定暂不买入", "未经验证的策略不能纳入模拟账户。"),
    ),
    "DEMO02": (
        (
            "2026-12-22 16:30:00",
            "announcement",
            "公告：调整部分材料价格",
            "下月起调整产品报价，下游接受程度尚待验证。",
        ),
        (
            "2026-12-23 09:35:00",
            "research",
            "A 队立题：提价传得下去吗",
            "先核对客户反馈和订单量，目前没有模拟委托。",
        ),
    ),
    "DEMO03": (
        ("2026-12-22 17:10:00", "announcement", "公告：扩建镜头产线", "试产进度将按季度披露。"),
        ("2026-12-29 14:08:00", "order", "模拟买入委托 1,400 股", "主模拟账户，限价 31.20 元。"),
        (
            "2026-12-29 14:09:00",
            "order",
            "已成交 700 股",
            "另有 700 股未成交。模拟委托记录，不是真实交易。",
        ),
    ),
}


def _events(stock: Listing, at: str, financials: list[Json]) -> list[Json]:
    events = _EVENTS.get(
        stock.symbol,
        (
            (
                "2026-12-24 16:10:00",
                "announcement",
                "公告：披露第三季度经营情况",
                f"{stock.name}发布季度经营资料。演示文档，非真实披露。",
            ),
        ),
    )
    cutoff = datetime.fromisoformat(f"{DEMO_DAY} {at}").replace(tzinfo=SHANGHAI)
    result = []
    if stock.symbol == "DEMO05":
        # Only the catalogue entry is licensed for this synthetic source.
        # No document, excerpt or intraday publication time exists here.
        received = datetime(2026, 12, 29, 9, 30, 3, tzinfo=SHANGHAI)
        entry = Timing(date(2026, 12, 28), received, received + timedelta(seconds=2))
        if entry.visible(cutoff):
            result.append(
                dict(
                    eventId="fixture/DEMO05/20261228/meeting/1",
                    kind="announcement",
                    title="公告：股东大会资料目录",
                    description="仅有目录权限，未取得原文。披露日只精确到日期。",
                    time=entry.available_at.strftime("%Y-%m-%d %H:%M:%S"),
                    catalogue=dict(
                        publishedDate=entry.published_at.isoformat(),
                        received=received.strftime("%Y-%m-%d %H:%M:%S"),
                    ),
                )
            )
    for label, kind, title, description in events:
        checked = datetime.fromisoformat(label).replace(tzinfo=SHANGHAI)
        if checked > cutoff:
            continue
        if kind == "announcement":
            # The synthetic announcement feed has a 3s transfer and 2s validation delay.
            timing = Timing(checked - timedelta(seconds=5), checked - timedelta(seconds=2), checked)
            description += (
                f" 披露 {timing.published_at:%H:%M:%S}，系统取得 {timing.received_at:%H:%M:%S}，"
                f"校验可用 {timing.available_at:%H:%M:%S}。"
            )
        # Deterministic across windows, restarts and replays. The fixture has
        # at most one original event per instrument, kind and UTC+8 second.
        result.append(
            dict(
                catalogue=None,
                eventId=f"fixture/{stock.symbol}/{kind}/{checked:%Y%m%d%H%M%S}/1",
                time=label,
                kind=kind,
                title=title,
                description=description,
            )
        )
    # Derive the event from the same point-in-time fact as the profile.
    for row in financials:
        if correction := row["correction"]:
            result.append(
                dict(
                    catalogue=None,
                    eventId=f"fixture/{stock.symbol}/financial/{row['date']}/{row['label']}/{correction['revision']}",
                    time=correction["available"],
                    kind="announcement",
                    title=f"三季报更正：{row['label']}",
                    description=(
                        f"由 {correction['previous']} 更正为 {row['value']}。"
                        f"披露 {correction['published']}，系统取得 {correction['received']}，"
                        f"校验可用 {correction['available']}。"
                    ),
                )
            )
    return sorted(result, key=lambda item: item["time"])


def _financials(stock: Listing, at: str) -> list[Json]:
    cutoff = datetime.fromisoformat(f"{DEMO_DAY} {at}").replace(tzinfo=SHANGHAI)
    reports = quarterly(stock)

    def yuan(value: int) -> str:
        return f"{Decimal(value) / YI_FEN:.2f} 亿元"

    result: list[Json] = []
    for field in dict.fromkeys(row.field for row in reports):
        chain = [row for row in reports if row.field == field]
        current = lookup(chain, cutoff)
        if current is None or current.value_fen is None:
            continue
        visible: Json = dict(
            correction=None,
            label=field,
            value=yuan(current.value_fen),
            date=str(current.report_date),
        )
        previous = next(
            (r for r in chain if r.revision == current.supersedes and r.timing.visible(cutoff)),
            None,
        )
        if previous is not None and previous.value_fen is not None:
            stamps = current.timing
            visible["correction"] = dict(
                previous=yuan(previous.value_fen),
                revision=current.revision,
                published=stamps.published_at.isoformat().replace("T", " ")[:19],
                received=stamps.received_at.strftime("%Y-%m-%d %H:%M:%S"),
                available=stamps.available_at.strftime("%Y-%m-%d %H:%M:%S"),
            )
        result.append(visible)
    if not result:
        return []
    timing = reports[0].timing
    revised = any(r.get("correction") for r in result)
    for label, stamp in (
        ("披露时间", timing.published_at),
        ("系统取得", timing.received_at),
        ("校验可用", timing.available_at),
    ):
        if isinstance(stamp, datetime):
            result.append(
                dict(
                    correction=None,
                    label=("首版" if revised else "") + label,
                    value=f"{stamp.month} 月 {stamp.day} 日 {stamp:%H:%M:%S}",
                    date=str(stamp.date()),
                )
            )
    return result


def _explain(stock: Listing, at: str, minutes: list[Candle]) -> tuple[str, list[str]]:
    if stock == MAIN:
        if at < "10:32:00":
            return "还没有量价提醒", [
                "12 月 24 日签下 3.2 亿元订单。",
                "合同对收入的影响尚待验证。",
            ]
        if at < "10:33:00":
            lots = minutes[-1].shares // 100 if minutes[-1].second == 37920 else 0
            return "这一分钟还没收齐", [
                f"10:32 起已收到 {lots:,} 手。",
                "分钟未结束，暂不判断是否放量。",
            ]
        evidence = [
            "10:32 这一分钟成交 5,642 手，过去 20 日同分钟平均 700 手，约 8 倍。",
            "12 月 24 日公告签下 3.2 亿元订单。合同与放量的因果关系待验证。",
        ]
        if at < "10:33:01":
            return "这一分钟刚收齐", evidence
        if at < "10:33:05":
            return "提醒刚到，还没人开始", ["量价扫描把提醒送给了总监，尚未分派。", *evidence]
        if at < "10:34:08":
            return "已派给 A、B，两队尚未开始", evidence
        if at < "15:20:00":
            return "还在研究，尚无委托", ["A 队核实订单，B 队验证放量。", *evidence]
        return "策略扣费后落后基准 0.8 个百分点", [
            "放量延续 v3.2 毛收益 5.6%，扣费后 4.2%，同期基准 5.0%。",
            "策略未过线，尚待总监决定。"
            if at < "16:20:00"
            else "策略未过线，主模拟账户有效目标为 0，没有委托。",
            *evidence,
        ]
    if stock.symbol == "DEMO02":
        return "A 队正在研究，尚无委托", [
            "12 月 23 日立题：提价传得下去吗？",
            "等待客户反馈和下一批订单数据。",
        ]
    if stock.symbol == "DEMO03" and at >= "14:08:00":
        explanation = "主模拟账户买入委托 1,400 股，限价 31.20 元。"
        if at < "14:09:00":
            return "已委托，等待成交", [explanation]
        return "已成交 700 股，另有 700 股未成交", [
            explanation,
            "14:09 已成交 700 股。现价和委托限价是两项不同读数。",
        ]
    return "今天暂无团队研究或委托", ["可先查阅公司公告，或加入自选继续观察。"]


def _comparison(stock: Listing) -> Json | None:
    # A missing daily series also rules out deriving its comparison values.
    if stock.symbol == "DEMO02":
        return None
    days = past_days(stock)
    return dict(
        close5=days[-5].close / 100 if len(days) >= 5 else None,
        close20=days[-20].close / 100 if len(days) >= 20 else None,
        averageVolume5=sum(day.shares for day in days[-5:]) / 5 if len(days) >= 5 else None,
    )


@lru_cache(maxsize=1)
def _catalogue() -> tuple[tuple[str, Json], ...]:
    # Only for this immutable, public demo fixture. The event timestamp is the
    # first usable second, including catalogues and corrected financials.
    items = [
        (stock.symbol, event)
        for stock in STOCKS
        for event in _events(stock, "17:20:00", _financials(stock, "17:20:00"))
    ]
    return tuple(sorted(items, key=lambda pair: pair[1]["time"]))


def discoveries(at: str, after: str | None = None) -> list[Json]:
    """An initial visible catalogue or just the records that crossed a new tick."""
    replay_second(at)
    cutoff = f"{DEMO_DAY} {at}"
    start = f"{DEMO_DAY} {after}" if after else ""
    return [
        dict(
            symbol=symbol,
            event=dict(event, catalogue=dict(event["catalogue"]) if event["catalogue"] else None),
        )
        for symbol, event in _catalogue()
        if start < event["time"] <= cutoff
    ]


def replay_marks() -> dict[str, list[str]]:
    """Build time-only keyboard navigation for the fixed demo. No titles or outcomes."""
    marks: dict[str, list[str]] = {"DEMO01": ["10:32:59"]}
    for symbol, event in _catalogue():
        if event["time"].startswith(str(DEMO_DAY)):
            marks.setdefault(symbol, []).append(event["time"][-8:])
    return marks


def _trial(events: list[Json]) -> Json | None:
    result = next((e for e in events if e["title"] == "B 队策略未过线"), None)
    if not result:
        return None
    # 4.1.1 flows §02 and R1. Historical review, not a new calculation.
    return dict(
        eventId=result["eventId"],
        strategy="放量延续 v3.2",
        grossBp=560,
        slippageBp=80,
        commissionBp=30,
        stampBp=30,
        netBp=420,
        benchmarkBp=500,
        drawdownBp=760,
        maxDrawdownBp=1000,
        heldOut=86,
        unseen=55,
        seen=29,
        quarantined=2,
        required=60,
    )


def trial_archive(symbol: str, at: str) -> Json | None:
    # Projection of 4.1.1's synthetic fo, S0 and Mp, amended by R1. Load the
    # large immutable series only on demand, once its result is visible.
    replay_second(at)
    if symbol != MAIN.symbol:
        return None
    trial = _trial(_events(MAIN, at, []))
    if trial is None:
        return None
    raw = json.loads(Path(__file__).with_name("trial_v32.json").read_bytes())
    last = raw["curve"][-1]
    if (
        raw["strategy"] != trial["strategy"]
        or last["netMilli"] != trial["netBp"] * 10
        or last["benchmarkMilli"] != trial["benchmarkBp"] * 10
        or any(
            sum(r["cohort"] == k for r in raw["samples"]) != trial[v]
            for k, v in (("seen", "seen"), ("unseen", "unseen"), ("pending", "quarantined"))
        )
    ):
        raise ValueError("演示曲线与封存结果不符")
    return dict(**raw, eventId=trial["eventId"])


# Projection of the 4.1.1 fixture ji / g1. Start with opening shares and cash.
# Only a recorded fill changes either. This is not an execution engine.
_HOLDINGS = (
    ("A", "DEMO05", 1200, 2900),
    ("A", "DEMO11", 1000, 3600),
    ("A", "DEMO04", 800, 5500),
    ("B", "DEMO02", 900, 4000),
    ("B", "DEMO03", 800, 1200),
    ("B", "DEMO06", 700, 9200),
    ("B", "DEMO07", 600, 5000),
    ("C", "DEMO10", 1200, 2200),
    ("C", "DEMO08", 1000, 1600),
    ("C", "DEMO12", 800, 3500),
)


def portfolio(at: str) -> Json:
    replay_second(at)
    symbol = "DEMO03"
    trace = _order_trace(symbol, _events(BY_SYMBOL[symbol], at, []))
    filled = trace["filled"] if trace else 0
    return dict(
        cashFen=16_101_700 - filled * 3120,
        previousFen=103_273_090,
        initialFen=100_000_000,
        positions=[
            dict(symbol=s, team=t, targetBp=target, shares=amount + (filled if s == symbol else 0))
            for t, s, target, amount in _HOLDINGS
        ],
    )


def _order_trace(symbol: str, events: list[Json]) -> Json | None:
    if symbol == "DEMO01":
        decision = next((e for e in events if e["title"] == "总监决定暂不买入"), None)
        if decision:
            return dict(
                kind="target",
                eventId=decision["eventId"],
                intentBp=500,
                allocationBp=3000,
                proposedBp=150,
                effectiveBp=0,
            )
    if symbol == "DEMO03" and (orders := [e for e in events if e["kind"] == "order"]):
        return dict(
            kind="order",
            eventId=orders[-1]["eventId"],
            limitFen=3120,
            requested=1400,
            filled=700 if len(orders) > 1 else 0,
        )
    return None


def detail(symbol: str, at: str, period: str = "1d", *, incremental: bool = False) -> Json:
    stock = BY_SYMBOL[symbol]
    if period not in PERIODS:
        raise ValueError("不支持的行情周期")
    second = replay_second(at)
    minutes, ticks = visible(stock, second)
    today = combine(minutes, complete=second >= CLOSE)
    reason, evidence = _explain(stock, at, minutes)
    financials = _financials(stock, at)
    events = _events(stock, at, financials)
    float_shares = 1_055_000_000 if stock == MAIN else (130 + stock.seed * 5) * 1_000_000
    return dict(
        quote=_quote(stock, minutes, ticks[-1]),
        open=today.opening / 100,
        high=today.high / 100,
        low=today.low / 100,
        amount=today.amount / 100,
        volume=today.shares,
        average=round(today.amount / today.shares / 100, 2),
        turnover=round(today.shares * 100 / float_shares, 2),
        limitUp=stock.upper / 100,
        limitDown=stock.lower / 100,
        bids=_depth(stock, ticks[-1], False),
        asks=_depth(stock, ticks[-1], True),
        trades=_trades(ticks),
        **_series(stock, period, minutes, today, incremental),
        events=events,
        trial=_trial(events),
        orderTrace=_order_trace(symbol, events),
        industry=stock.industry,
        profile=f"{stock.name}主营{stock.product}。虚构演示公司，以下为合成财报数据。",
        financials=financials,
        reason=reason,
        evidence=evidence,
        comparison=_comparison(stock),
    )
