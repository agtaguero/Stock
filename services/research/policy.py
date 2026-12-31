"""Deny-by-default capability checks. No external transport exists in P1."""

from dataclasses import dataclass
from typing import Literal

from packages.contracts.research import Location, ResearchOptions

_PURPOSES = frozenset(
    {"display", "calculate", "send", "followup", "summary", "cache", "save", "export", "adopt"}
)


def _names(value: frozenset[str]) -> bool:
    return (
        type(value) is frozenset
        and bool(value)
        and all(type(item) is str and item and item == item.strip() for item in value)
    )


@dataclass(frozen=True)
class Material:
    fields: frozenset[str]
    allowed: frozenset[str]
    expires_at: int | None = None

    def allows(self, use: str, now: object) -> bool:
        return (
            type(use) is str
            and type(now) is int
            and now >= 0
            and _names(self.allowed)
            and self.allowed <= _PURPOSES
            and use in self.allowed
            and (
                self.expires_at is None or (type(self.expires_at) is int and now < self.expires_at)
            )
        )


def permitted(
    materials: tuple[Material, ...], use: str, now: object, fields: frozenset[str]
) -> bool:
    """Derived data keeps every ancestor's restrictions, including summaries and tool returns."""
    return (
        type(materials) is tuple
        and bool(materials)
        and _names(fields)
        and all(
            type(m) is Material
            and m.allows(use, now)
            and _names(m.fields)
            and fields.issubset(m.fields)
            for m in materials
        )
    )


FINANCIAL = Material(
    frozenset({"symbol", "period", "field", "amountFen", "version", "available", "source"}),
    frozenset({"display", "calculate"}),
)


@dataclass(frozen=True)
class Candidate:
    recipient: str
    model: str
    version: str | None
    capabilities: frozenset[str]
    locations: frozenset[Location]
    unattended: bool


@dataclass(frozen=True)
class Quota:
    remaining: int | None
    personal: int
    pending: int

    @property
    def usable(self) -> int:
        if self.remaining is None or any(
            type(n) is not int or n < 0 for n in (self.remaining, self.personal, self.pending)
        ):
            return 0
        return max(0, self.remaining - self.personal - self.pending)


@dataclass(frozen=True)
class Channel:
    logged_in: bool
    entitled: bool
    location: Location
    background: bool
    short: Quota
    weekly: Quota


def eligibility(
    options: ResearchOptions,
    channel: Channel,
    catalogue: tuple[Candidate, ...],
    model: str,
    version: str,
    materials: tuple[Material, ...],
    fields: frozenset[str],
    now: int,
    use: Literal["send", "followup", "summary"] = "send",
) -> str | None:
    """Return a blocking reason for the pinned candidate. Never pick a substitute."""
    if not options.permissions.research:
        return "尚未授权研究"
    if not channel.logged_in or not channel.entitled:
        return "当前设备的身份或服务资格未核实"
    if (
        use not in ("send", "followup", "summary")
        or not options.permissions.send
        or not permitted(materials, use, now, fields)
    ):
        return "资料或字段不允许发送"
    if channel.background and not options.permissions.background:
        return "未授权关窗后继续"
    match = next(
        (c for c in catalogue if c.recipient == options.recipient and c.model == model), None
    )
    if not match or channel.location not in match.locations:
        return "运行位置未获准使用所选模型"
    if channel.background and not match.unattended:
        return "未核实无人值守资格"
    if not version or match.version != version:
        return "模型版本待重新核对"
    if not {"structured", "evidence"}.issubset(match.capabilities):
        return "尚未核实结构化输出与证据能力"
    if min(channel.short.usable, channel.weekly.usable) < 1:
        return "短期或周额度不足，或实际余量未知"
    return None


def blocked(options: ResearchOptions, location: Location, now: int) -> str | None:
    if not options.permissions.research:
        return "请先允许 A 队离线研究"
    if options.recipient != "fixture":
        # P1 has no provider identity, catalogue, outgoing method or implicit fallback.
        unknown = Quota(None, 0, 0)
        return eligibility(
            options,
            Channel(False, False, location, options.permissions.background, unknown, unknown),
            (),
            "",
            "",
            (FINANCIAL,),
            FINANCIAL.fields,
            now,
        )
    if not permitted((FINANCIAL,), "calculate", now, FINANCIAL.fields):
        return "本地复算权限已失效"
    return None
