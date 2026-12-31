"""AI11. A fail-closed, in-process rehearsal with two separate cutoffs.

The test clock supplies the actual sealing times. As in pilot_teams.Board,
only the exact seat object assigned by the rehearsal is accepted. No transport,
live clock, signing authority, account write or order path exists.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from services.market.instruments import local
from services.research.pilot_teams import Seat
from services.simulation.p2_allocation import MANAGERS, Budget, Combined, Limits, Target, combine

type Absence = Literal["quota", "timeout", "disconnected", "unavailable"]


@dataclass(frozen=True, slots=True, eq=False)
class Director:
    term: str

    def __post_init__(self):
        if type(self.term) is not str or not self.term.strip():
            raise ValueError("缺总监任期")


@dataclass(frozen=True, slots=True)
class Window:
    freeze: datetime
    team: datetime
    director: datetime
    next_print: datetime

    def __post_init__(self):
        if (
            not local(self.freeze)
            < local(self.team)
            < local(self.director)
            < local(self.next_print)
        ):
            raise ValueError("须依次冻结、团队封存、总监封存，再观察新的成交记录")


@dataclass(frozen=True, slots=True)
class Version:
    seat: Seat | Director
    number: int
    window: Window
    sealed: datetime
    until: datetime
    value: Budget | Target
    revoked_at: datetime | None = None

    def __post_init__(self):
        if type(self.number) is not int or self.number < 1:
            raise ValueError("版本须为正整数")
        if type(self.window) is not Window or not self.window.freeze <= local(self.sealed) < local(
            self.until
        ):
            raise ValueError("目标版本时间冲突")
        if self.revoked_at is not None and local(self.revoked_at) < local(self.sealed):
            raise ValueError("撤销时间早于封存")
        if not (
            (type(self.seat) is Seat and self.seat.team in MANAGERS and type(self.value) is Target)
            or (type(self.seat) is Director and type(self.value) is Budget)
        ):
            raise PermissionError("经理只能提交本队目标，总监只能提交机构预算")


@dataclass(frozen=True, slots=True)
class Filing:
    old: Version | None
    current: Version | Absence

    def __post_init__(self):
        if self.old is not None and type(self.old) is not Version:
            raise ValueError("缺少旧版封存记录")


@dataclass(frozen=True, slots=True)
class Appointment:
    seat: Seat | Director
    permitted: bool
    eligible: bool

    def __post_init__(self):
        if type(self.permitted) is not bool or type(self.eligible) is not bool:
            raise ValueError("任期的独立许可和资格必须明确")


@dataclass(frozen=True, slots=True)
class Checks:
    """A snapshot of independent checks at the *use* of the proposed budget."""

    seats: tuple[Appointment, Appointment, Appointment]
    chief: Appointment
    account: bool
    prices: bool
    reconciled: bool
    risk: bool
    stopped: bool

    def __post_init__(self):
        if (
            type(self.seats) is not tuple
            or len(self.seats) != 3
            or type(self.chief) is not Appointment
            or type(self.chief.seat) is not Director
            or any(
                type(g) is not Appointment or type(g.seat) is not Seat or g.seat.team != team
                for g, team in zip(self.seats, MANAGERS, strict=True)
            )
        ):
            raise PermissionError("只能使用本轮指定的经理和总监")
        if any(
            type(x) is not bool
            for x in (self.account, self.prices, self.reconciled, self.risk, self.stopped)
        ):
            raise ValueError("须明确账户、估值、对账、风险和全局停止状态")

    def block(self) -> str | None:
        for good, reason in (
            (not self.stopped, "stopped"),
            (self.account, "account"),
            (self.reconciled, "unsettled"),
            (self.prices, "stale"),
            (self.risk, "risk"),
        ):
            if not good:
                return reason
        return None


@dataclass(frozen=True, slots=True)
class Finding:
    source: Literal["new", "prior", "unused", "blocked"]
    reason: str
    version: int | None = None
    missed: str | None = None


@dataclass(frozen=True, slots=True)
class Decision:
    chief: Finding
    teams: tuple[Finding, ...]
    blocked: str | None
    result: Combined | None
    budget: Budget | None = None
    targets: tuple[Target | None, ...] = ()

    @property
    def active_hold(self) -> bool:
        return self.blocked is None and self.chief.reason == "hold" and self.chief.source == "new"


def _prior_valid(v: Version, window: Window) -> bool:
    earlier = v.window
    if earlier.director >= window.freeze:
        return False
    if type(v.seat) is Director:
        return earlier.team <= v.sealed < earlier.director
    return earlier.freeze <= v.sealed < earlier.team


def _select(
    grant: Appointment, request: Filing, window: Window, now: datetime
) -> tuple[Finding, Version | None]:
    is_chief = type(grant.seat) is Director
    start = window.team if is_chief else window.freeze
    end = window.director if is_chief else window.team
    current = request.current
    old = request.old
    missed = None
    if type(current) is str and current in ("quota", "disconnected", "timeout", "unavailable"):
        missed = current
    elif type(current) is Version:
        if current.sealed >= end:
            missed = "late" if current.sealed <= now else "timeout"
        elif current.sealed < start or current.window != window:
            return Finding("blocked", "window"), None
        elif old and current.number <= old.number:
            return Finding("blocked", "revision"), None
    else:
        return Finding("blocked", "unverified"), None
    selected = old if missed else current

    def blocked(why: str) -> tuple[Finding, None]:
        return Finding("blocked", why, missed=missed), None

    if not grant.permitted:
        return blocked("permission")
    if not grant.eligible:
        return blocked("qualification")
    if type(selected) is not Version:
        return blocked("missing")
    if selected.seat is not grant.seat:
        return blocked("term")
    if missed and not _prior_valid(selected, window):
        return blocked("not_prior")
    if selected.revoked_at is not None and selected.revoked_at <= now:
        return blocked("revoked")
    if selected.until <= now:
        return blocked("expired")
    if missed:
        return Finding("prior", "carried", selected.number, missed), selected
    if is_chief:
        # Here only an unchanged approved budget may be renewed. A transfer is
        # a different procedure and needs its own independent monthly review.
        if (
            old is None
            or old.seat is not grant.seat
            or not _prior_valid(old, window)
            or old.until <= now
            or (old.revoked_at is not None and old.revoked_at <= now)
            or old.value != selected.value
        ):
            return blocked("requires_allocation_review")
        return Finding("new", "hold", selected.number), selected
    reason = (
        "cash" if type(selected.value) is Target and selected.value.cash == 10_000 else "target"
    )
    return Finding("new", reason, selected.number), selected


def evaluate(
    window: Window,
    now: datetime,
    checks: Checks,
    director: Filing,
    teams: tuple[Filing, Filing, Filing],
    limits: Limits,
) -> Decision:
    """Only inspect complete current seals or the single last approved version.

    Never search further back after a withdrawal, expired or superseded seal.
    A late response can explain a miss. Its payload cannot replace any version.
    """
    now = local(now)
    if now < window.director:
        raise PermissionError("未到总监截止，不能提前披露")
    if type(checks) is not Checks or type(limits) is not Limits:
        raise ValueError("独立核验结果不完整")
    if (
        type(teams) is not tuple
        or len(teams) != 3
        or any(type(f) is not Filing for f in (*teams, director))
    ):
        raise ValueError("缺少固定席位的申报记录")
    gate = checks.block()
    if gate or now >= window.next_print:
        reason = gate or "print_seen"
        return Decision(Finding("blocked", reason), (), reason, None)
    chief, policy = _select(checks.chief, director, window, now)
    if policy is None or type(policy.value) is not Budget:
        return Decision(chief, (), "director/" + chief.reason, None)
    picks: list[Finding] = []
    targets: list[Target | None] = []
    blocked = None
    for team, grant, request, weight in zip(
        MANAGERS, checks.seats, teams, policy.value.teams, strict=True
    ):
        if not weight:
            picks.append(Finding("unused", "zero_weight"))
            targets.append(None)
            continue
        note, version = _select(grant, request, window, now)
        picks.append(note)
        if version is None or type(version.value) is not Target:
            blocked = blocked or team + "/" + note.reason
            targets.append(None)
        else:
            targets.append(version.value)
    if blocked:
        return Decision(chief, tuple(picks), blocked, None)
    try:
        result = combine(policy.value, tuple(targets), limits)
    except PermissionError:
        return Decision(chief, tuple(picks), "industry", None)
    return Decision(chief, tuple(picks), None, result, policy.value, tuple(targets))
