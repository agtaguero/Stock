"""Small, fully synthetic source checks for the offline data centre."""

from dataclasses import replace
from datetime import datetime, timedelta

from .instruments import DEMO_DAY, SHANGHAI, STARTS, Instrument, hhmmss, minute_gaps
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
    return items
