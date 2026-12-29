"""Offline source-routing replay, scoped to one pre-authorised product.

The clock, adapter outcomes and licence deadlines are fixture inputs. The
router never opens a connection or attempts credential discovery. Adapters
with the same upstream share one quota, retry deadline and health state.
"""

from collections import deque
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from enum import IntEnum, StrEnum

from .instruments import local
from .quality import Decision, Observation, QuoteStream

_PROBE_INTERVAL = timedelta(seconds=10)


class Failure(StrEnum):
    RATE_LIMIT = "rate_limit"
    TIMEOUT = "timeout"
    SERVER = "server"
    DENIED = "denied"
    EXPIRED = "expired"
    SCHEMA = "schema"


@dataclass(frozen=True, slots=True)
class Upstream:
    name: str
    adapters: tuple[str, ...]
    expires_at: datetime
    interval: timedelta

    def __post_init__(self) -> None:
        local(self.expires_at)
        if (
            not self.name
            or not self.adapters
            or not all(self.adapters)
            or self.interval <= timedelta()
        ):
            raise ValueError("来源、包装库和获准间隔不能为空")


@dataclass(slots=True)
class _Health:
    upstream: Upstream
    next_request: datetime
    stopped: Failure | None = None
    failures: int = 0
    recovering: bool = False
    last_failure: datetime | None = None
    good_probe_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class Switch:
    previous: str | None
    current: str | None
    reason: str
    start: datetime
    last_trusted: datetime | None
    end: datetime | None = None


class SourcePool:
    """Run one fixed-clock sequence of responses for a subscribed instrument.

    Upstreams are in preferred order. Each call simulates one instantaneous
    request opportunity. A permission stop needs explicit re-verification.
    A recovering route must pass two fresh, separated probes before reuse.
    """

    def __init__(self, stream: QuoteStream, sources: Sequence[Upstream], at: datetime):
        self.stream = stream
        self._now = local(at)
        self._routes: dict[str, _Health] = {}
        self._adapters: dict[str, _Health] = {}
        for source in sources:
            if source.name in self._routes:
                raise ValueError("同一上游须合并登记")
            route = self._routes[source.name] = _Health(source, self._now)
            for adapter in source.adapters:
                if adapter in self._adapters:
                    raise ValueError("包装库重复登记")
                self._adapters[adapter] = route
        self.active: str | None = None
        self.switches: list[Switch] = []
        # A reused stream must not inherit the old grant, even with no valid route.
        self.stream.interrupt()
        self._advance(at)

    def current(
        self, at: datetime, *, max_age: timedelta = timedelta(seconds=30)
    ) -> Observation | None:
        """Check authority and trade age on use, including between request slots."""
        self._advance(at)
        if self.active is None:
            return None
        return self.stream.recent(self._now, max_age=max_age)

    def _advance(self, at: datetime) -> None:
        at = local(at)
        if at < self._now or at.date() != self.stream.day:
            raise ValueError("请求时钟倒退或跨交易日")
        self._now = at
        for route in self._routes.values():
            if at >= route.upstream.expires_at:
                route.stopped = Failure.EXPIRED
        self._select(Failure.EXPIRED if self.switches else "start")

    def _select(self, reason: str) -> None:
        chosen = next(
            (key for key, r in self._routes.items() if not r.stopped and not r.recovering), None
        )
        if chosen != self.active:
            if self.switches:
                self.switches[-1] = replace(self.switches[-1], end=self._now)
            last = self.stream.latest
            self.switches.append(
                Switch(self.active, chosen, reason, self._now, last.event_at if last else None)
            )
            self.stream.interrupt()
            self.active = chosen

    def reverify(self, upstream: str, at: datetime, *, expires_at: datetime) -> None:
        """Called only after an independent permission/schema review."""
        self._advance(at)
        route = self._routes[upstream]
        if not route.stopped or local(expires_at) <= self._now:
            raise ValueError("需要已停用的能力与有效的新许可")
        route.upstream = replace(route.upstream, expires_at=expires_at)
        route.stopped = None
        route.last_failure = self._now
        route.good_probe_at = None
        route.recovering = True

    def _fail(self, route: _Health, reason: Failure, retry_after: timedelta) -> None:
        route.failures += 1
        route.last_failure = self._now
        route.recovering = True
        route.good_probe_at = None
        if reason in (Failure.DENIED, Failure.EXPIRED, Failure.SCHEMA):
            route.stopped = reason
        else:
            delay = timedelta(seconds=min(60, 2 ** min(6, route.failures)))
            route.next_request = max(route.next_request, self._now + max(delay, retry_after))
        self._select(reason)

    def replay(
        self,
        adapter: str,
        at: datetime,
        response: Observation | Failure,
        *,
        retry_after: timedelta = timedelta(),
    ) -> Decision | str:
        """Return a checked event or a routing reason. Suppressed calls consume no slot."""
        self._advance(at)
        route = self._adapters[adapter]
        source = route.upstream
        if route.stopped:
            return route.stopped.value
        if not route.recovering and source.name != self.active:
            return "standby"
        if self._now < route.next_request:
            return "throttled"
        route.next_request = self._now + source.interval
        if isinstance(response, Failure):
            self._fail(route, response, retry_after)
            return response.value
        if response.source != source.name:
            self._fail(route, Failure.SCHEMA, timedelta())
            return Failure.SCHEMA.value
        if response.backfill:
            return Decision(response, "backfill")
        if route.recovering:
            # Probe snapshots do not mutate the public event or volume watermark.
            result = QuoteStream(self.stream.instrument, self.stream.day).accept(
                response, self._now
            )
            latest = self.stream.latest
            previous = latest.event_at if latest else None
            stamp = response.event_at
            if (
                result.strict_price_fen is None
                or stamp is None
                or (route.last_failure and stamp < route.last_failure)
                or (previous and stamp <= previous)
                or (route.good_probe_at and stamp <= route.good_probe_at)
            ):
                route.good_probe_at = None
                route.next_request = max(route.next_request, self._now + _PROBE_INTERVAL)
                return "probe_rejected"
            if route.good_probe_at is None:
                route.good_probe_at = stamp
                route.next_request = max(route.next_request, self._now + _PROBE_INTERVAL)
                return "probing"
            route.recovering = False
            route.failures = 0
            self._select("recovered")
            if source.name != self.active:
                return "standby"
        if self.stream.usable is None and response.event_at is not None:
            # An old response queued before a switch cannot restore the new stream.
            try:
                if local(response.event_at) < self.switches[-1].start:
                    return Decision(response, "stale")
            except ValueError:
                return Decision(response, "invalid_time")
        return self.stream.accept(response, self._now)


class Tier(IntEnum):
    RISK = 1
    PENDING_ORDER = 2
    WATCH = 3
    BACKFILL = 4


@dataclass(frozen=True, slots=True)
class Demand:
    instrument_id: str
    team: str
    tier: Tier


@dataclass(frozen=True, slots=True)
class Allocation:
    covered: tuple[str, ...]
    uncovered: tuple[str, ...]


def allocate(demands: Sequence[Demand], capacity: int) -> Allocation:
    """Schedule one approved product; input order is the server request order.

    Merge duplicate securities even across teams. Within each priority rotate
    teams from the first pending requester, preserving each team's FIFO order.
    """
    if type(capacity) is not int or capacity < 0:
        raise ValueError("订阅名额必须为非负整数")
    queues: dict[Tier, dict[str, deque[str]]] = {tier: {} for tier in Tier}
    for item in demands:
        if not item.instrument_id or not item.team or not isinstance(item.tier, Tier):
            raise ValueError("订阅申请缺少证券、团队或有效优先级")
        queues[item.tier].setdefault(item.team, deque()).append(item.instrument_id)
    plan: dict[str, None] = {}
    for tier in queues.values():
        waiting = deque(tier.values())
        while waiting:
            team = waiting.popleft()
            while team and team[0] in plan:
                team.popleft()
            if team:
                plan[team.popleft()] = None
            if team:
                waiting.append(team)
    order = tuple(plan)
    return Allocation(order[:capacity], order[capacity:])
