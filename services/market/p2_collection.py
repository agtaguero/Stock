"""M01 in-memory replay. One fixed tier, a synthetic source and no transport."""

from dataclasses import dataclass
from threading import Lock


@dataclass(frozen=True, slots=True)
class Feed:
    """One pre-approved partition. The listing identity includes market and product."""

    upstream: str
    permit: str
    product: str
    instrument_id: str
    fields: frozenset[str]
    private: bool

    def __post_init__(self) -> None:
        if (
            type(self.private) is not bool
            or not isinstance(self.fields, frozenset)
            or not self.fields
            or not all(
                isinstance(s, str) and s.strip()
                for s in (
                    self.upstream,
                    self.permit,
                    self.product,
                    self.instrument_id,
                    *self.fields,
                )
            )
        ):
            raise ValueError("虚构源、许可、产品、证券、字段和共享范围必须明确")


@dataclass(frozen=True, slots=True)
class Delivery:
    feed: Feed
    cycle: int
    price_fen: int


class Inbox:
    """Subscriber view. No peer names, request counts, demand log or lookup by team."""

    def __init__(self) -> None:
        self._history: tuple[Delivery, ...] = ()

    @property
    def history(self) -> tuple[Delivery, ...]:
        return self._history


@dataclass(frozen=True, slots=True, eq=False)
class Lease:
    generation: int
    expires_at: int


@dataclass(frozen=True, slots=True, eq=False)
class Request:
    """An in-flight reply from the fake source, matched by object identity."""

    reply: Delivery


type _Group = tuple[Feed, Inbox | None]


class Collector:
    """One trusted controller drives the replay clock and grants subscriptions.

    The lock serializes reservations and publication with revocation and takeover.
    No worker, disk, network, credential or user-supplied callback is involved.
    """

    def __init__(self) -> None:
        self._lock = Lock()
        self._second = 0
        self._lease: Lease | None = None
        self._grants: dict[Inbox, frozenset[Feed]] = {}
        self._members: dict[_Group, set[Inbox]] = {}
        self._issued: set[_Group] = set()
        self._pending: dict[Request, tuple[Inbox, ...]] = {}

    def open(self, *allowed: Feed) -> Inbox:
        with self._lock:
            inbox = Inbox()
            self._grants[inbox] = frozenset(allowed)
            return inbox

    def subscribe(self, inbox: Inbox, feed: Feed) -> None:
        with self._lock:
            if feed not in self._grants.get(inbox, ()):
                raise PermissionError("订阅未获准或已结束")
            group = (feed, inbox if feed.private else None)
            self._members.setdefault(group, set()).add(inbox)

    def close(self, inbox: Inbox) -> None:
        with self._lock:
            for feed in self._grants.pop(inbox, ()):
                group = (feed, inbox if feed.private else None)
                members = self._members.get(group)
                if members:
                    members.discard(inbox)
                    if not members:
                        del self._members[group]

    @property
    def _cycle(self) -> int:
        return self._second // 5

    def advance(self, seconds: int) -> None:
        if type(seconds) is not int or seconds < 0:
            raise ValueError("回放时钟只能前进整数秒")
        with self._lock:
            cycle = self._cycle
            self._second += seconds
            if self._cycle != cycle:
                self._issued.clear()
                self._pending.clear()

    def acquire(self, *, takeover: Lease | None = None) -> Lease:
        with self._lock:
            old = self._lease
            if old and self._second < old.expires_at and takeover is not old:
                raise PermissionError("已有有效采集租约")
            self._lease = Lease(old.generation + 1 if old else 1, self._second + 12)
            # Fence in-flight replies, but preserve reservations for this cycle.
            self._pending.clear()
            return self._lease

    def _valid(self, lease: Lease) -> bool:
        return self._lease is not None and self._lease is lease and self._second < lease.expires_at

    def dispatch(self, lease: Lease) -> tuple[Request, ...]:
        with self._lock:
            if not self._valid(lease):
                raise PermissionError("租约已失效")
            issued = []
            for group, members in self._members.items():
                if group in self._issued:
                    continue
                self._issued.add(group)
                feed, _ = group
                request = Request(Delivery(feed, self._cycle, 1000 + self._cycle))
                self._pending[request] = tuple(members)
                issued.append(request)
            return tuple(issued)

    def publish(self, lease: Lease, request: Request) -> bool:
        with self._lock:
            if not self._valid(lease):
                return False
            delivered = False
            for inbox in self._pending.pop(request, ()):
                if inbox in self._grants:
                    inbox._history += (request.reply,)
                    delivered = True
            return delivered
