"""Local, fixed-input simulations only. No destinations, model text or market payloads."""

from typing import Annotated, Literal, Self

from pydantic import BeforeValidator, model_validator

from packages.contracts.pilot_research import (
    CloudProvider,
    CloudScenario,
    Count,
    PilotResearch,
    _zero,
)
from packages.contracts.research import Address, Operation, Strict

type PilotChannel = Literal["phone", "email"]
type PilotTeamId = Literal["A", "B", "C", "D", "main"]
type PreferenceAction = Literal["subscribe", "unsubscribe", "retain", "forget"]
type ReceiptAction = Literal["accept", "confirm", "fail", "unknown", "retry"]
type ReplayAction = Literal["start", "play", "settle", "expire", "correct", "stop_all"]
type DeliveryState = Literal[
    "queued", "accepted", "confirmed", "failed", "unknown", "expired", "revoked", "superseded"
]
type EventKind = Literal["plan", "order", "fill", "cancel", "expire", "correct"]


class ResourceCheck(Strict, defer_build=False):
    """This endpoint accepts only an empty object. No user code, file paths or tool arguments."""


class PilotCommand(Strict, defer_build=False):
    operation: Operation
    database: Address
    scope: Address
    revision: Count
    action: PreferenceAction | ReceiptAction | ReplayAction | Literal["run"]
    provider: CloudProvider | None = None
    scenario: CloudScenario | None = None
    team: PilotTeamId | None = None
    channel: PilotChannel | None = None

    @model_validator(mode="after")
    def validate_intent(self) -> Self:
        expected: set[str] = set()
        if self.action == "run":
            expected = {"provider", "scenario"}
        elif self.action in ("subscribe", "unsubscribe", "retain", "forget"):
            expected = {"team", "channel"}
        elif self.action in ("accept", "confirm", "fail", "unknown", "retry"):
            expected = {"channel"}
        supplied = self.model_fields_set - {"operation", "database", "scope", "revision", "action"}
        if expected != supplied or any(getattr(self, field) is None for field in expected):
            raise ValueError("请核对操作与选项")
        return self


class PilotPreference(Strict):
    team: PilotTeamId
    channel: PilotChannel
    subscribed: bool
    retained: bool
    actions: list[PreferenceAction]


class PilotDelivery(Strict):
    channel: PilotChannel
    eventId: str
    version: Count
    state: DeliveryState
    attempts: Count
    confirmedAt: str | None
    detail: str
    actions: list[ReceiptAction]


class PilotEvent(Strict):
    id: str
    original: str | None
    version: Count
    kind: EventKind
    time: str
    title: str
    detail: str
    filledShares: Count
    cancelledShares: Count
    remainingShares: Count
    averageFen: Count | None
    deliveries: list[PilotDelivery]


class PilotDelay(Strict):
    label: str
    start: str | None
    status: Literal["候选报价", "计划已失效", "送达未证实", "无合格报价"]
    visible: str | None
    askFen: Count | None
    differenceFen: int | None


class PilotFollow(Strict):
    subscriptions: list[PilotPreference]
    actions: list[ReplayAction]
    phase: Literal["idle", "active", "cancelled", "expired", "corrected"]
    run: Count
    strategy: str
    symbol: str
    shares: Count
    limitFen: Count
    activeAt: str
    stopAt: str
    basis: str
    risk: str
    firstConfirmedAt: str | None
    timeline: list[PilotEvent]
    delay: list[PilotDelay]
    externalSends: Annotated[Literal[0], BeforeValidator(_zero)]
    restored: bool


class PilotPreview(Strict):
    """Read-only, redacted copy. Never an address or transport instruction."""

    eventId: str
    original: str | None
    version: Count
    confirmedAt: str
    subject: str
    body: str


class PilotMailbox(Strict):
    channel: PilotChannel
    mode: Literal["team", "risk-only", "off"]
    state: Literal[
        "idle",
        "inactive",
        "next",
        "queued",
        "accepted",
        "unknown",
        "failed",
        "expired",
        "revoked",
        "superseded",
        "invalid",
        "ready",
    ]
    preview: PilotPreview | None

    @model_validator(mode="after")
    def checked(self) -> Self:
        if (self.preview is not None) != (self.state == "ready"):
            raise ValueError("只有已核对的演练回执可展示消息")
        if self.preview is not None and self.mode != "team":
            raise ValueError("保留风险提醒不能接收委托消息")
        return self


class PilotStatus(Strict):
    database: Address
    scope: Address
    revision: Count
    message: str
    research: PilotResearch
    follow: PilotFollow
    mailboxes: list[PilotMailbox]


class PilotEntry(Strict):
    revision: Count
    recordedUtc: str
    action: str
    run: Count
    message: str


class PilotArchive(Strict):
    database: Address
    scope: Address
    entries: list[PilotEntry]
    before: Count | None
