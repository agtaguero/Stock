"""Read-only projections for the fictitious 2026-12-29 research desk."""

from datetime import date, datetime
from typing import Literal

from pydantic import ConfigDict, Field

from .schema import Clock, Model


class ArchiveRecord(Model):
    """An appended record cannot be edited through a returned projection."""

    model_config = ConfigDict(frozen=True)


class IntakeChecks(ArchiveRecord):
    sources: str
    distinct: str
    test: str
    resources: str


type HoldGroup = Literal["来源不足", "难以验证", "重复信息", "投入过高"]


class HoldWindow(ArchiveRecord):
    group: HoldGroup
    due: date


class IntakeDecision(ArchiveRecord):
    at: Clock
    action: Literal["open", "join", "hold"]
    judge: str
    reason: str
    topic: str | None
    owner: str
    nextStep: str
    expires: str
    estimateFen: int = Field(ge=0)
    checks: IntakeChecks | None
    observation: HoldWindow | None = None


class IntakeNote(ArchiveRecord):
    key: str
    company: str
    source: str
    original: str
    happened: Clock
    received: Clock
    decision: IntakeDecision | None


class IntakeTask(ArchiveRecord):
    key: str
    company: str
    question: str
    at: Clock
    kind: Literal["morning", "open", "wake"]
    trigger: str | None
    previous: str | None


class AuditCount(ArchiveRecord):
    group: HoldGroup
    eligible: int = Field(ge=0)
    waiting: int = Field(ge=0)


class AuditFinding(ArchiveRecord):
    state: Literal["missed", "kept", "unknown"]
    evidence: str
    nextStep: str


class AuditRow(ArchiveRecord):
    key: str
    company: str
    filed: datetime
    source: str
    original: str
    judge: str
    reason: str
    observation: HoldWindow
    finding: AuditFinding | None


class IntakeAudit(ArchiveRecord):
    frozen: datetime
    draw: Clock
    rule: str
    seed: str
    counts: list[AuditCount]
    selected: list[AuditRow] = Field(max_length=10)
    reported: Clock | None


class TeamViewpoint(ArchiveRecord):
    stance: Literal["observe", "test", "object", "raise"]
    evidence: str = Field(min_length=1, max_length=120)
    horizon: str = Field(min_length=1, max_length=80)
    invalidated: str = Field(min_length=1, max_length=120)
    requestedBp: int | None = Field(strict=True, ge=1, le=10_000)
    basis: str = Field(min_length=1, max_length=240)
    counter: str = Field(min_length=1, max_length=240)
    nextReview: str = Field(min_length=1, max_length=240)
    intent: str = Field(min_length=1, max_length=120)


class RuleReceipt(ArchiveRecord):
    at: Clock
    limitBp: int = Field(strict=True, ge=0, le=1500)
    excessBp: int = Field(strict=True, ge=0, le=10_000)


class CounterStamp(ArchiveRecord):
    at: Clock
    channel: Literal["deepseek", "qwen"]


class TeamPosition(ArchiveRecord):
    team: Literal["A", "B", "C", "D"]
    status: Literal["absent", "writing", "sealed", "published", "missed"]
    submitted: Clock | None
    late: Clock | None
    view: TeamViewpoint | None
    rule: RuleReceipt | None
    challenge: CounterStamp | None
    manager: str | None
    channel: Literal["openai", "deepseek", "qwen"] | None


class CouncilMemo(ArchiveRecord):
    at: Clock
    kind: Literal["director", "discussion"]
    message: str


class TeamRound(ArchiveRecord):
    topic: str
    frozen: Clock
    deadline: Clock
    positions: list[TeamPosition] = Field(min_length=4, max_length=4)
    memos: list[CouncilMemo]


class Intake(Model):
    source: Literal["fixture"]
    date: Literal["2026-12-29"]
    at: Clock
    notes: list[IntakeNote]
    tasks: list[IntakeTask]
    audit: IntakeAudit | None
    rounds: list[TeamRound]
