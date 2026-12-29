"""Small, fully synthetic source checks for the offline data centre."""

from dataclasses import replace
from datetime import datetime, timedelta

from .fundamentals import YI_FEN, View, backfill_example, lookup
from .instruments import DEMO_DAY, SHANGHAI, STARTS, Instrument, hhmmss, minute_gaps
from .providers import Demand, Failure, SourcePool, Tier, Upstream, allocate
from .quality import Book, Kind, Level, Observation, Quantity, QuoteStream


def _item(category: str, title: str, reason: str, effect: str) -> dict[str, str]:
    return dict(category=category, title=title, reason=reason, effect=effect)


def diagnostics() -> list[dict[str, str]]:
    """Replay known exceptions separately from the normal 13-security library."""
    stock = Instrument("XSHE", "stock", "000001", DEMO_DAY)
    stream = QuoteStream(stock, DEMO_DAY)
    start = datetime.combine(DEMO_DAY, datetime.min.time(), SHANGHAI)
    at = start + timedelta(hours=10)
    close = at + timedelta(hours=5)
    quantity = Quantity(3, "手", 100)
    event = Observation(
        instrument_id=stock.instrument_id,
        source="A",
        event_id="1",
        event_at=at,
        published_at=at,
        received_at=at,
        price_fen=1000,
        suspended=False,
        book=Book((Level(1001, quantity),), (Level(1000, quantity),)),
    )
    result = stream.accept(event, at)
    late = stream.accept(replace(event, event_at=at - timedelta(days=1)), at)
    snapshot = replace(
        event,
        event_id="2",
        kind=Kind.CLOSE,
        event_at=close,
        published_at=close,
        received_at=close,
        book=None,
    )
    stream.accept(snapshot, close)
    daily = replace(snapshot, source="B", price_fen=1010)
    stream.accept(daily, close)
    gaps = minute_gaps((hhmmss(t) for t in STARTS if hhmmss(t) != "10:32:00"), as_of=close)
    items = [
        _item(
            "授权",
            "仅限离线演示",
            "尚未接入获准的真实行情源，实际比测 0 天。",
            "不能作为实时行情或交易依据。",
        )
    ]
    if stream.conflicts:
        first, second = stream.conflicts[-1]
        if first.price_fen is None or second.price_fen is None:
            raise ValueError("价格冲突缺少原始报价")
        items.append(
            _item(
                "报价",
                "收盘价冲突",
                f"同一时点快照 {first.price_fen / 100:.2f} 元，日线 {second.price_fen / 100:.2f} 元。",
                "保留两份原值，严格计算排除该价格。",
            )
        )
    if result.book_quality == "crossed" and result.strict_price_fen is not None:
        items.append(
            _item(
                "盘口",
                "买价高于卖价",
                "买一 10.01 元，卖一 10.00 元。",
                "隔离盘口，保留独立有效的最新价。",
            )
        )
    if late.quality == "wrong_session":
        items.append(
            _item(
                "时钟", "收到昨日报价", "源时间与当前交易日不符。", "不覆盖今日价格，不触发提醒。"
            )
        )
    if gaps:
        items.append(
            _item(
                "交易阶段",
                "缺少一分钟",
                f"应有 {len(STARTS)} 根，缺 {gaps[0][:5]} 开始的这一根。",
                "保留缺口，午休与收盘竞价不补线。",
            )
        )
    # A separate capability is intentionally interrupted. It does not affect
    # the market screen or its replay cursor.
    routing = SourcePool(
        QuoteStream(stock, DEMO_DAY),
        (
            Upstream("A", ("A1", "A2"), close, timedelta(seconds=1)),
            Upstream("B", ("B1",), close, timedelta(seconds=1)),
        ),
        at,
    )
    routing.replay("A1", at, replace(event, book=None))
    routing.replay(
        "A2", at + timedelta(seconds=1), Failure.RATE_LIMIT, retry_after=timedelta(seconds=30)
    )
    routing.replay("B1", at + timedelta(seconds=2), Failure.TIMEOUT)
    if routing.active is None and routing.stream.latest:
        last = routing.stream.latest.event_at
        if last:
            items.append(
                _item(
                    "来源",
                    "两路中断",
                    "主源限流，两种包装库共享退避时间，备用源超时。",
                    f"保留 {last:%H:%M:%S} 的旧价，暂停触发，恢复不补单。",
                )
            )
    requests = [
        Demand(f"DEMO0{n}", team, Tier.PENDING_ORDER)
        for team, group in (("A", (1, 3, 5)), ("B", (2, 4, 6)))
        for n in group
    ]
    slots = allocate(requests, 5)
    items.append(
        _item(
            "订阅",
            f"{len(requests)} 只申请，覆盖 {len(slots.covered)} 只",
            "同级按队轮转，队内按申请顺序分配。",
            f"{', '.join(slots.uncovered)} 未覆盖，等待名额。",
        )
    )
    versions = backfill_example()
    april = datetime(2026, 4, 1, 10, tzinfo=SHANGHAI)
    rebuilt = lookup(versions, april, view=View.REBUILT, known_at=at)
    latest = lookup(versions, april, view=View.REVIEW, known_at=at)
    if lookup(versions, april) is None and rebuilt and latest:
        if rebuilt.value_fen is not None and latest.value_fen is not None:
            items.append(
                _item(
                    "财报",
                    "4 月 1 日系统尚未知情",
                    "3 月披露、6 月更正，两版均到 7 月才取得。",
                    f"按披露重建为 {rebuilt.value_fen // YI_FEN} 亿元，最新复核为 {latest.value_fen // YI_FEN} 亿元。",
                )
            )
    return items
