"""Closed synthetic M01/M12 exercise. No external input, persistence or transport."""

from collections import Counter
from dataclasses import replace
from datetime import datetime, time, timedelta

from .instruments import DEMO_DAY, SHANGHAI, Instrument
from .p2_collection import Collector, Feed
from .p2_coverage import TEAMS, ConfirmedHalt, Report, common_scan
from .quality import Observation

__all__ = ["exercise"]

_CHECK = datetime.combine(DEMO_DAY, time(10), SHANGHAI)


def _collection(identity: str) -> tuple[int, int, bool, bool]:
    worker = Collector()
    shared = Feed("demo", "base", "snapshot", identity, frozenset(("price", "status")), False)
    private = replace(shared, private=True)
    separate = replace(shared, permit="other")
    windows = (worker.open(shared), worker.open(shared))
    a, b, c = worker.open(shared), worker.open(shared, private), worker.open(shared, separate)
    tool = worker.open(shared)
    background = (a, b, c, tool)
    clients = (*windows, *background)
    for client in clients:
        worker.subscribe(client, shared)

    first = worker.acquire()
    requests = worker.dispatch(first) + worker.dispatch(first)
    for request in requests:
        worker.publish(first, request)
    subscribers = sum(len(client.history) == 1 for client in clients)
    for window in windows:
        worker.close(window)

    worker.advance(5)
    (ongoing,) = worker.dispatch(first)
    if not worker.publish(first, ongoing) or any(len(i.history) != 2 for i in background):
        raise RuntimeError("关窗后长期订阅中断")

    worker.advance(5)
    (abandoned,) = worker.dispatch(first)
    second = worker.acquire(takeover=first)
    rejected = not worker.publish(first, abandoned)
    if worker.publish(second, abandoned) or worker.dispatch(second):
        raise RuntimeError("接管时重发了旧请求")

    worker.advance(5)
    (resumed,) = worker.dispatch(second)
    if not worker.publish(second, resumed):
        raise RuntimeError("接管后未恢复采集")
    worker.advance(5)
    (late,) = worker.dispatch(second)
    worker.advance(2)  # Exact lease expiry, still in the original five-second cycle.
    expired = not worker.publish(second, late)
    third = worker.acquire()
    if worker.dispatch(third):
        raise RuntimeError("租约到期后同周期重复请求")

    worker.subscribe(b, private)
    worker.subscribe(c, separate)
    worker.advance(3)
    partitions = worker.dispatch(third)
    for request in partitions:
        worker.publish(third, request)
    histories = ((a, ()), (b, (private,)), (c, (separate,)), (tool, ()))
    isolated = (
        len(partitions) == 3
        and all(len(window.history) == 1 for window in windows)
        and all(
            tuple(r.feed for r in client.history) == (shared,) * 4 + extras
            for client, extras in histories
        )
    )
    return len(requests), subscribers, rejected and expired, isolated


def _fixture() -> tuple[tuple[Instrument, ...], tuple[Report, ...], tuple[ConfirmedHalt, ...]]:
    roster = tuple(Instrument("XSHE", "stock", f"99{i:04d}", DEMO_DAY) for i in range(1, 101))
    halts = tuple(
        ConfirmedHalt(stock.instrument_id, _CHECK - timedelta(minutes=5), TEAMS)
        for stock in roster[:2]
    )

    def quote(number: int, age: int = 2, delay: int = 0) -> Observation:
        stamp = _CHECK - timedelta(seconds=age)
        return Observation(
            instrument_id=roster[number - 1].instrument_id,
            source="demo",
            event_id=str(number),
            event_at=stamp,
            published_at=stamp,
            received_at=_CHECK + timedelta(seconds=delay),
            price_fen=1000 + number // 2,
            suspended=False,
        )

    # 3 and 4 never reply. 5 misses the deadline. 6 has two aligned, conflicting prices.
    reports = [
        Report(quote(5, delay=1), TEAMS),
        Report(quote(6), TEAMS),
        Report(replace(quote(6), source="demo-two", price_fen=1004), TEAMS),
        Report(quote(7, age=31), TEAMS),
        Report(quote(8, age=35), TEAMS),
        *(Report(quote(i), TEAMS) for i in range(9, 101)),
    ]
    # A private reply could fill a timeout or disqualify the highest common score.
    for number in (3, 100):
        extra = replace(quote(number), source="demo-extra", price_fen=9000)
        reports.append(Report(extra, frozenset(("B",))))
    return roster, tuple(reports), halts


def exercise() -> dict[str, int | bool]:
    """Return aggregate counts only. All replay state belongs to this invocation."""
    roster, reports, halts = _fixture()
    requests, subscribers, blocked, isolated = _collection(roster[8].instrument_id)
    scan = common_scan(roster, reports, halts, as_of=_CHECK)
    shared = tuple(row for row in reports if row.viewers == TEAMS)
    baseline = common_scan(roster, shared, halts, as_of=_CHECK)
    failures = Counter(reason for _, reason in scan.coverage.failures)
    bp = scan.coverage_bp
    if bp is None or len(scan.selection.ranking) != scan.coverage.qualified:
        raise RuntimeError("应验范围或合格样本与排名不符")
    return {
        "upstreamRequests": requests,
        "subscribers": subscribers,
        "staleBlocked": blocked,
        "privateIsolated": isolated and len(shared) < len(reports) and scan == baseline,
        "roster": scan.coverage.roster,
        "expected": scan.coverage.expected,
        "qualified": scan.coverage.qualified,
        "coverageBp": bp,
        "timeouts": failures["timeout"],
        "conflicts": failures["conflict"],
        "stale": failures["stale"],
        "halts": len(scan.halts),
        "externalRequests": 0,
    }
