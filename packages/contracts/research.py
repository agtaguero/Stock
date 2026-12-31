"""Wire contract for a single-seat, offline disclosure rehearsal."""

from typing import Annotated, Literal, Self

from pydantic import ConfigDict, Field, model_validator

from packages.contracts.schema import Model

type Permission = Literal["research", "send", "background", "pay", "search", "writeTools", "trade"]
type Action = Literal["save", "start", "pause", "resume", "stop", "revoke", "reconcile"]
type Location = Literal["local", "server"]
type Phase = Literal["draft", "running", "paused", "stopped", "revoked", "expired", "completed"]
type Address = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
type Operation = Annotated[str, Field(pattern=r"^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$")]


class Strict(Model):
    model_config = ConfigDict(strict=True, extra="forbid")


class Permissions(Strict):
    research: bool = False
    send: bool = False
    background: bool = False
    pay: bool = False
    search: bool = False
    writeTools: bool = False
    trade: bool = False


class ResearchOptions(Strict):
    permissions: Permissions
    recipient: Literal["fixture", "subscription", "api", "independent"] = "fixture"
    scenario: Literal["normal", "limited", "unknown", "partial", "startup", "mismatch"] = "normal"
    minutes: int = Field(default=30, ge=1, le=1440)
    budgetFen: int = Field(default=0, ge=0, le=15_000)

    @model_validator(mode="after")
    def paid_requires_opt_in(self) -> Self:
        if self.budgetFen and not self.permissions.pay:
            raise ValueError("未选择模拟计费时上限应为零")
        return self


class ResearchCommand(Strict, defer_build=False):
    operation: Operation
    database: Address
    location: Location
    revision: int = Field(ge=0, le=2**53 - 1)
    action: Action
    options: ResearchOptions | None = None
    permission: Permission | None = None

    @model_validator(mode="after")
    def check_payload(self) -> Self:
        if (self.action in ("start", "save")) != (self.options is not None):
            raise ValueError("只有保存和启动需要完整选项")
        if self.permission is not None and self.action != "revoke":
            raise ValueError("请核对要撤回的权限")
        return self


class ResearchReport(Model):
    symbol: str
    period: str
    field: str
    unit: Literal["分"]
    valueFen: int
    revision: int
    eventId: str
    replaces: str | None
    published: str
    acquired: str
    available: str
    cutoff: str
    conclusion: str
    challenge: str
    followUp: str
    tool: str
    model: str
    confirmed: str


class ResearchJob(Model):
    id: str
    topic: str
    eventId: str
    kind: Literal["initial", "review"]
    cutoff: str
    stage: Literal[
        "queued",
        "reserved",
        "sent",
        "recovered",
        "waiting",
        "unknown",
        "done",
        "cancelled",
        "blocked",
        "rejected",
    ]
    attempts: int
    request: str | None
    report: ResearchReport | None


class ResearchPlan(Model):
    id: int
    revision: int
    serial: int
    location: Location
    phase: Phase
    options: ResearchOptions
    started: str | None
    expires: str | None
    updated: str
    delivered: int
    jobs: list[ResearchJob]
    reason: str
    retryAt: str | None


class ResearchCharge(Model):
    request: str
    job: str
    plan: int
    month: str
    stage: Literal["reserved", "sent", "unknown", "settled", "released"]
    reservedFen: int
    actualFen: int | None
    updated: str


class ResearchBalance(Model):
    month: str
    capFen: int
    reservedFen: int
    sentFen: int
    unknownFen: int
    settledFen: int
    remainingFen: int
    excessFen: int
    frozen: bool
    unresolved: int


class ResearchLog(Model):
    plan: int
    time: str
    text: str
    operation: str | None


class ResearchReceipt(Model):
    operation: str
    action: Action
    revision: int
    confirmed: str
    phase: Phase
    plan: int
    received: str | None = None
    permission: Permission | None = None


class ResearchStatus(Model):
    database: str
    location: Location
    confirmed: str
    heartbeat: str
    plan: ResearchPlan
    balance: ResearchBalance
    charges: list[ResearchCharge]
    history: list[ResearchLog]
    receipt: ResearchReceipt | None
    requests: Literal[0]
    expenseFen: Literal[0]
    previous: list[int]
