"""A subscription cursor is an offset in an immutable trading-day fixture.

The replay's logical clock only advances while subscribed. It is safe to re-derive
state at an offset after restart. A different tape must have a different identity.
"""

from decimal import Decimal
from functools import lru_cache

from packages.contracts.schema import Alert, Delta, Frame, Library, Quote, Snapshot, TestNotice
from services.foundation.storage import Store
from services.market import demo
from services.market.instruments import DEMO_DAY, OPEN, hhmmss, replay_second

DATASET = "demo-20261229-v1"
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


def _value(rule: Alert, quotes: dict[str, Quote], at: str) -> Decimal:
    q = quotes[rule.symbol]
    price = Decimal(str(q.price))
    if rule.metric == "change":
        return (price / Decimal(str(q.prevClose)) - 1) * 100
    if rule.metric == "volume":
        return Decimal(demo.detail(rule.symbol, at)["volume"])
    return price


def tick(sequence: int, store: Store, library: Library) -> Frame:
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
    )
    notices: list[TestNotice] = []
    previous = {q.symbol: q for q in old.quotes}
    current = {q.symbol: q for q in new.quotes}
    for rule in store.preferences(library).alerts:
        if not rule.enabled:
            continue
        a = _value(rule, previous, old.at)
        b = _value(rule, current, new.at)
        if not crossed(rule, a, b):
            continue
        key = f"{DATASET}:{library}:{rule.id}:{new.sequence}"
        condition = "上穿" if rule.direction == "above" else "下穿"
        unit = {"price": "元", "change": "%", "volume": "股"}[rule.metric]
        title = f"{current[rule.symbol].name} · {condition} {rule.value:g}{unit}"
        if store.record_notice(key, title, new.at):
            notices.append(TestNotice(id=key, title=title, at=new.at))
    return Frame(delta=delta, notices=notices)
