"""No-I/O cloud job preflight.

One immutable scheduling cut, one active profile per provider. This forecasts
available work. It cannot reserve real quota, invoke a model, sign or trade.
"""

from dataclasses import dataclass
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from packages.contracts.research import ResearchOptions

from .p2_catalog import KEY, Listing, Scope, Snapshot, natural
from .pilot_cloud import Blocked
from .policy import Candidate, Channel, Material, eligibility, permitted

type Role = Literal[
    "director",
    "risk-review",
    "A",
    "B",
    "C",
    "D",
    "A-counter",
    "B-counter",
    "C-counter",
    "D-counter",
    "review",
    "comparison",
    "extract",
    "sort",
]
type Reason = Literal[
    "ok",
    "alternative",
    "absent",
    "policy",
    "identity",
    "scope",
    "stale",
    "entitlement",
    "background",
    "research",
    "send",
    "funds",
    "unknown",
    "cap",
    "catalogue",
    "rights",
    "revision",
    "ability",
    "material",
    "expired",
    "paused",
    "changed",
    "incomplete",
]

# Lower numbers go first. A task cannot promote itself by changing a label in a model reply.
_RULES: dict[Role, tuple[int, tuple[CloudProvider, ...]]] = {
    "director": (0, ("openai",)),
    "risk-review": (1, ("openai",)),
    "A-counter": (1, ("deepseek",)),
    "B-counter": (1, ("deepseek",)),
    "C-counter": (1, ("qwen",)),
    "D-counter": (1, ("qwen",)),
    "A": (2, ("openai",)),
    "B": (2, ("openai",)),
    "C": (2, ("deepseek",)),
    "review": (2, ("openai",)),
    "comparison": (3, ("openai", "deepseek", "qwen")),
    "extract": (3, ("openai",)),
    "D": (4, ("openai",)),
    "sort": (5, ("deepseek", "openai")),
}
_REGULAR = frozenset({"extract", "sort"})
_MAX_AGE = 300  # synthetic seconds from the oldest page, never a real TTL
_MAX_JOBS = 1024


@dataclass(frozen=True, slots=True)
class Pin:
    model: str
    revision: str

    def __post_init__(self) -> None:
        if not all(type(x) is str and KEY.fullmatch(x) for x in (self.model, self.revision)):
            raise Blocked("型号与版本需要分别冻结")


@dataclass(frozen=True, slots=True)
class Job:
    number: int
    role: Role
    scope: Scope
    approved: tuple[Pin, ...]
    due: int
    units: int
    materials: tuple[Material, ...]
    fields: frozenset[str]
    controlled: bool = False

    def __post_init__(self) -> None:
        if (
            not natural(self.number, 1)
            or type(self.role) is not str
            or self.role not in _RULES
            or type(self.scope) is not Scope
            or not natural(self.due, 1)
            or not natural(self.units, 1)
            or type(self.approved) is not tuple
            or not 1 <= len(self.approved) <= 8
            or any(type(p) is not Pin for p in self.approved)
            or len({p.model for p in self.approved}) != len(self.approved)
            or type(self.controlled) is not bool
            or type(self.materials) is not tuple
            or not self.materials
            or type(self.fields) is not frozenset
            or not self.fields
        ):
            raise Blocked("任务或事先批准的型号清单不完整")


@dataclass(frozen=True, slots=True)
class Assessment:
    """Separate, trusted control record. No evidence inferred from provider display names."""

    scope: Scope
    compared: Listing
    candidate: Candidate
    roles: frozenset[Role]
    assessed: int
    until: int


@dataclass(frozen=True, slots=True)
class Profile:
    active: Scope
    consent: Scope | None
    until: int
    options: ResearchOptions
    channel: Channel
    directory: Snapshot | None
    checks: tuple[Assessment, ...]
    zero_extra: bool | None = None
    paused: bool = False


@dataclass(frozen=True, slots=True)
class Choice:
    job: Job
    reason: Reason
    pin: Pin | None = None
    primary_issue: Reason | None = None

    @property
    def assigned(self) -> int:
        return self.job.units if self.pin is not None else 0


@dataclass(frozen=True, slots=True)
class Cut:
    at: int
    choices: tuple[Choice, ...]


def _gate(job: Job, profile: Profile, now: int, held: int) -> Reason | None:
    scope = job.scope
    ch = profile.channel
    options = profile.options
    flags = options.permissions
    if profile.paused is not False:
        return "paused"
    if ch.logged_in is not True:
        return "identity"
    if profile.active != scope or profile.consent != scope or ch.location != scope.location:
        return "scope"
    if not natural(profile.until) or now >= profile.until:
        return "expired"
    if ch.entitled is not True:
        return "entitlement"
    if flags.research is not True:
        return "research"
    if type(ch.background) is not bool or (ch.background and flags.background is not True):
        return "background"
    if flags.send is not True:
        return "send"
    if options.recipient != ("subscription" if scope.provider == "openai" else "independent"):
        return "policy"
    if (
        profile.zero_extra is not True
        or options.budgetFen != 0
        or flags.pay is not False
        or flags.trade is not False
        or flags.writeTools is not False
        or flags.search is not False
    ):
        return "funds"
    if not permitted(job.materials, "send", now, job.fields):
        return "material"
    directory = profile.directory
    if directory is None:
        return "incomplete"
    if directory.scope != scope:
        return "scope"
    if not (
        natural(directory.started)
        and natural(directory.observed)
        and directory.started <= directory.observed <= now < directory.started + _MAX_AGE
    ):
        return "stale"
    for window in (ch.short, ch.weekly):
        if not all(natural(n) for n in (window.remaining, window.personal, window.pending)):
            return "unknown"
    if min(ch.short.usable, ch.weekly.usable) < job.units + held:
        return "cap"
    return None


def _verify(job: Job, profile: Profile, pin: Pin, now: int) -> Reason | None:
    directory = profile.directory
    entry = directory.get(pin.model) if directory is not None else None
    if entry is None:
        return "catalogue"
    if job.scope.provider == "qwen" and (
        not directory or not directory.rights_observed or entry.inference is not True
    ):
        return "rights"
    matches = [a for a in profile.checks if a.candidate.model == pin.model]
    if len(matches) != 1:
        return "revision"
    proof = matches[0]
    c = proof.candidate
    if proof.scope != job.scope:
        return "scope"
    if (
        proof.compared != entry
        or c.version != pin.revision
        or not natural(proof.assessed)
        or not natural(proof.until)
        or not proof.assessed <= now < proof.until
    ):
        return "revision"
    if (
        c.recipient != profile.options.recipient
        or type(c.locations) is not frozenset
        or job.scope.location not in c.locations
    ):
        return "scope"
    if profile.channel.background and c.unattended is not True:
        return "background"
    if type(proof.roles) is not frozenset or job.role not in proof.roles:
        return "ability"
    if (
        entry.text is False
        or type(c.capabilities) is not frozenset
        or "usage" not in c.capabilities
    ):
        return "ability"
    if job.role not in _REGULAR and (
        entry.tool_hint is False or "readonly-tool" not in c.capabilities
    ):
        return "ability"
    if eligibility(
        profile.options,
        profile.channel,
        (c,),
        pin.model,
        pin.revision,
        job.materials,
        job.fields,
        now,
    ):
        return "ability"
    return None


def _choose(job: Job, profile: Profile | None, now: int, held: int) -> Choice:
    if now >= job.due:
        return Choice(job, "expired")
    if job.scope.provider not in _RULES[job.role][1]:
        return Choice(job, "policy")
    if profile is None:
        return Choice(job, "absent")
    stop = _gate(job, profile, now, held)
    if stop:
        return Choice(job, stop)
    first = job.approved[0]
    issue = _verify(job, profile, first, now)
    if issue is None:
        return Choice(job, "ok", first)
    if (
        job.role in _REGULAR
        and not job.controlled
        and issue in ("catalogue", "ability", "revision")
    ):
        for alt in job.approved[1:]:
            if _verify(job, profile, alt, now) is None:
                return Choice(job, "alternative", alt, issue)
    return Choice(job, issue)


def preview(jobs: tuple[Job, ...], profiles: tuple[Profile, ...], now: int) -> Cut:
    """Coalesce identical steps. Do not silently choose between two accounts or conflicting jobs."""
    if (
        not natural(now)
        or type(jobs) is not tuple
        or len(jobs) > _MAX_JOBS
        or type(profiles) is not tuple
        or len(profiles) > 3
    ):
        raise Blocked("批次过大或时钟失效")
    pool: dict[CloudProvider, Profile] = {}
    for p in profiles:
        if type(p) is not Profile or p.active.provider in pool:
            raise Blocked("同一路径不得混用多个身份或额度窗口")
        pool[p.active.provider] = p
    unique: dict[int, Job] = {}
    for job in jobs:
        if type(job) is not Job or unique.setdefault(job.number, job) != job:
            raise Blocked("同一步骤出现冲突，整批待核")
    held: dict[CloudProvider, int] = {}
    result = []
    for job in sorted(unique.values(), key=lambda job: (_RULES[job.role][0], job.due, job.number)):
        service = job.scope.provider
        used = held.get(service, 0)
        choice = _choose(job, pool.get(service), now, used)
        held[service] = used + choice.assigned
        result.append(choice)
    return Cut(now, tuple(result))


def recheck(previous: Cut, profiles: tuple[Profile, ...], now: int) -> Cut:
    """Review the same frozen selection before hand-off. Never reopen or substitute a step."""
    if (
        not natural(now)
        or not natural(previous.at)
        or previous.at > now
        or len(previous.choices) > _MAX_JOBS
        or len({c.job.number for c in previous.choices}) != len(previous.choices)
    ):
        raise Blocked("上次核对的时间或步骤失效")
    pinned = tuple(c.job for c in previous.choices if c.pin is not None)
    # Check the winning cut together. Never backfill earlier denials with lower priorities.
    candidates = {c.job.number: c for c in preview(pinned, profiles, now).choices}
    result = []
    for c in previous.choices:
        if c.pin is None:
            result.append(c)
            continue
        current = candidates[c.job.number]
        if current.pin is None:
            result.append(current)
        elif current.pin != c.pin:
            result.append(Choice(c.job, "changed"))
        else:
            result.append(c)
    return Cut(now, tuple(result))
