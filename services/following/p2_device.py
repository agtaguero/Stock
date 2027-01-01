"""Read-only as-of projection of a single synthetic B-TEST delivery thread.

Arrival is a fact from the closed test device. Observation is the separate
instant at which the backend has a valid receipt. Neither establishes reading.
No external recipient, address, transport, user content or account.
"""

from dataclasses import dataclass
from typing import Literal

from services.foundation.rehearsal import second

from .p2_order_events import ZERO, Update
from .p2_queue import Channel

type Side = Literal["recipient", "sender"]
type State = Literal["empty", "current", "expired", "withdrawn", "unverified"]
_ORIGIN = second(ZERO)
_UNTIL = {e: second(e.end) - _ORIGIN for e in Update}
_START = {e: second(e.start) - _ORIGIN for e in Update}


def _check(ok: bool):
    if not ok:
        raise ValueError("演练时刻、收件渠道或同版回执不一致")


def _clock(t: int):
    _check(type(t) is int and -60 <= t <= 86400)


@dataclass(frozen=True, slots=True)
class Arrival:
    item: Update
    channel: Channel
    received: int
    observed: int

    def __post_init__(self):
        _check(type(self.item) is Update and self.item is not Update.REFUSED)
        _check(type(self.channel) is str and self.channel in ("phone", "email"))
        _clock(self.received)
        _clock(self.observed)
        _check(_START[self.item] <= self.received <= self.observed)


@dataclass(frozen=True, slots=True)
class Seen:
    """No proof timestamp before it is available to the sender."""

    item: Update
    received: int
    observed: int | None


@dataclass(frozen=True, slots=True)
class Snapshot:
    state: State
    current: Update | None
    seen: tuple[Seen, ...]
    eligible_order: bool


class Device:
    """One run, one channel, one uninterrupted subscription, historical views only."""

    def __init__(
        self, channel: Channel, arrivals: tuple[Arrival, ...], *, withdrawn: int | None = None
    ):
        _check(type(channel) is str and channel in ("phone", "email"))
        _check(type(arrivals) is tuple and len(arrivals) <= 64)
        if withdrawn is not None:
            _clock(withdrawn)
        entries: dict[Update, Arrival] = {}
        for item in arrivals:
            _check(type(item) is Arrival and item.channel == channel)
            _check(entries.setdefault(item.item, item) == item)
        self._entries = tuple(sorted(entries.values(), key=lambda r: r.item.version))
        self._withdrawn = withdrawn

    def at(self, through: int, side: Side) -> Snapshot:
        _clock(through)
        _check(type(side) is str and side in ("recipient", "sender"))
        seen = tuple(
            Seen(a.item, a.received, a.observed if a.observed <= through else None)
            for a in self._entries
            if (a.received if side == "recipient" else a.observed) <= through
        )
        # The original order is the only possible basis. Even the device
        # cannot count it until a proof is known. Never infer a new alert.
        eligible = any(
            v.item is Update.ORDER and v.observed is not None and v.received < _UNTIL[Update.ORDER]
            for v in seen
        )
        if self._withdrawn is not None and through >= self._withdrawn:
            return Snapshot("withdrawn", None, seen, eligible)
        if not seen:
            return Snapshot("empty", None, seen, False)
        latest = seen[-1].item
        if latest is Update.CORRECTION and not any(
            v.item is Update.CANCELLED and v.observed is not None and v.observed <= _START[latest]
            for v in seen
        ):
            return Snapshot("unverified", None, seen, eligible)
        # Match PlanRelay.received(): the frozen schedule retires B1-C1
        # when the correction is published, even for a channel without it.
        if through >= _UNTIL[latest] or (
            latest is Update.CANCELLED and through >= _START[Update.CORRECTION]
        ):
            return Snapshot("expired", None, seen, eligible)
        return Snapshot("current", latest, seen, eligible)
