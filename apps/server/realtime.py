"""A subscription cursor is an offset in an immutable trading-day fixture.

The replay's logical clock only advances while subscribed. It is safe to re-derive
state at an offset after restart. A different tape must have a different identity.
"""

from decimal import Decimal
from functools import lru_cache

from packages.contracts.schema import (
    Alert,
    Delta,
    FocusUpdate,
    Frame,
    Library,
    Period,
    Quote,
    Snapshot,
    TestNotice,
)
from services.foundation.storage import Store, notice_prefix
from services.market import demo
from services.market.fixture import BY_SYMBOL, visible
from services.market.instruments import DEMO_DAY, OPEN, hhmmss, replay_second

DATASET = "demo-20261229-v3"
LAST = replay_second("17:20:00") - OPEN


@lru_cache(maxsize=64)
def snapshot(at: str) -> Snapshot:
    seq = replay_second(at) - OPEN
    return Snapshot.model_validate(
        {
            "at": at,
            "date": DEMO_DAY.isoformat(),
            "dataset": DATASET,
            "sequence": seq,
            "quotes": demo.quotes(at),
            "indices": demo.indices(at),
            "discoveries": demo.discoveries(at),
            "portfolio": demo.portfolio(at),
        }
    )


def changed(before: list[Quote], after: list[Quote]) -> list[Quote]:
    old = {q.symbol: q for q in before}
    return [q for q in after if old.get(q.symbol) != q]


def crossed(rule: Alert, before: Decimal, after: Decimal) -> bool:
    threshold = Decimal(str(rule.value))
    if rule.direction == "above":
        return before < threshold <= after
    return before > threshold >= after


@lru_cache(maxsize=64)
def _volume(symbol: str, at: str) -> Decimal:
    bars, _ = visible(BY_SYMBOL[symbol], replay_second(at))
    return Decimal(sum(bar.shares for bar in bars))


def _value(rule: Alert, quotes: dict[str, Quote], at: str) -> Decimal:
    q = quotes[rule.symbol]
    price = Decimal(str(q.price))
    if rule.metric == "change":
        return (price / Decimal(str(q.prevClose)) - 1) * 100
    if rule.metric == "volume":
        return _volume(rule.symbol, at)
    return price


def focus_update(symbol: str, at: str, period: Period) -> FocusUpdate:
    return FocusUpdate(**demo.detail(symbol, at, period, incremental=True))


def tick(
    sequence: int,
    store: Store,
    library: Library,
    focus: tuple[str, ...] = (),
    period: Period = "1d",
) -> Frame:
    """Only advancing playback may emit a local test notice. REST replay never writes."""
    if not 0 <= sequence < LAST:
        raise ValueError("订阅位置越界")
    old = snapshot(hhmmss(OPEN + sequence))
    new = snapshot(hhmmss(OPEN + sequence + 1))
    delta = Delta(
        at=new.at,
        sequence=new.sequence,
        dataset=DATASET,
        quotes=changed(old.quotes, new.quotes),
        indices=changed(old.indices, new.indices),
        # The immutable catalogue is sorted by first visibility. Reuse the
        # validated suffix, including all simultaneous disclosures.
        discoveries=(new.discoveries or [])[len(old.discoveries or []) :] or None,
        portfolio=new.portfolio if old.portfolio != new.portfolio else None,
    )
    notices: list[TestNotice] = []
    previous = {q.symbol: q for q in old.quotes}
    current = {q.symbol: q for q in new.quotes}
    prefs = store.preferences(library)
    for rule in prefs.alerts:
        if not rule.enabled:
            continue
        a = _value(rule, previous, old.at)
        b = _value(rule, current, new.at)
        if not crossed(rule, a, b):
            continue
        key = notice_prefix(DATASET, library, rule.id) + (
            "once" if rule.once else str(new.sequence)
        )
        condition = "上穿" if rule.direction == "above" else "下穿"
        unit = {"price": "元", "change": "%", "volume": "股"}[rule.metric]
        display = format(Decimal(str(rule.value)).normalize(), ",f")
        title = f"{current[rule.symbol].name} · {condition} {display}{unit}"
        if store.record_notice(key, title, new.at, library=library, revision=prefs.revision):
            notices.append(TestNotice(id=key, title=title, at=new.at))
    updates = [focus_update(symbol, new.at, period) for symbol in focus]
    return Frame(delta=delta, notices=notices, focus=updates)
