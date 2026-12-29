"""Isolated data-centre walk-through using the same freshness and routing rules as research."""

from dataclasses import dataclass
from datetime import datetime, time, timedelta

from .instruments import DEMO_DAY, SHANGHAI, Instrument
from .providers import Failure, SourcePool, Upstream
from .quality import Decision, Observation, QuoteStream


@dataclass(frozen=True, slots=True)
class Receipt:
    second: int
    source: str
    price: int | None = None
    original: int | None = None
    failed: Failure | None = None
    backfill: bool = False
    suspended: bool | None = False


# A and B are invented sources. Values are in fen, times relative to 10:00:00.
# Only the first input lacks a short name. Its permanent instrument id is known.
RECEIPTS = (
    Receipt(0, "A", 1000),
    Receipt(2, "A", 1002),
    Receipt(3, "A", 999, original=1),
    Receipt(4, "A", failed=Failure.RATE_LIMIT),
    Receipt(5, "B", failed=Failure.TIMEOUT),
    Receipt(7, "B", 1003),
    Receipt(17, "B", 1004),
    Receipt(18, "B", 1001, original=6, backfill=True),
    Receipt(19, "B"),
    Receipt(20, "B", suspended=None),
    Receipt(21, "B", suspended=True),
    Receipt(22, "B", 1008),
    Receipt(35, "A", 1009),
    Receipt(45, "A", 1011),
)


def replay_source(step: int) -> dict[str, object]:
    """Rebuild only the selected prefix. Nothing from a later receipt enters the response."""
    if not 0 <= step < len(RECEIPTS):
        raise ValueError("回放位置越界")
    origin = datetime.combine(DEMO_DAY, time(10), SHANGHAI)
    stock = Instrument("XSHE", "stock", "990001", DEMO_DAY)
    stream = QuoteStream(stock, DEMO_DAY)
    upstreams = tuple(
        Upstream(name, (name,), origin + timedelta(hours=5), timedelta(seconds=1))
        for name in ("A", "B")
    )
    router = SourcePool(stream, upstreams, origin)
    for i, row in enumerate(RECEIPTS[: step + 1]):
        now = origin + timedelta(seconds=row.second)
        stamp = now if row.original is None else origin + timedelta(seconds=row.original)
        response = row.failed or Observation(
            source=row.source,
            event_id=str(i),
            instrument_id=stock.instrument_id,
            event_at=stamp,
            published_at=stamp,
            received_at=now,
            price_fen=row.price,
            name="离线样本" if i else None,
            suspended=row.suspended,
            backfill=row.backfill,
        )
        result = router.replay(
            row.source,
            now,
            response,
            retry_after=timedelta(seconds=30) if row.failed == Failure.RATE_LIMIT else timedelta(),
        )
        if i != step:
            continue
        latest = stream.latest
        current = router.current(now, max_age=timedelta(seconds=5))
        if not latest or not latest.event_at or latest.price_fen is None:
            raise ValueError("回放缺少初始报价")
        return {
            "step": i,
            "steps": len(RECEIPTS),
            "at": now.strftime("%H:%M:%S"),
            "source": row.source,
            "active": router.active,
            "eventAt": None if row.failed else stamp.strftime("%H:%M:%S"),
            "price": row.price / 100 if row.price is not None else None,
            "hasName": isinstance(response, Observation) and bool(response.name),
            "outcome": result.quality if isinstance(result, Decision) else result,
            "accepted": isinstance(result, Decision)
            and result.strict_price_fen is not None
            and result.event is current,
            "lastAt": latest.event_at.strftime("%H:%M:%S"),
            "lastPrice": latest.price_fen / 100,
            "lastSource": latest.source,
            "usable": current is not None,
        }
    raise ValueError("回放位置越界")
