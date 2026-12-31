"""Read-only projections for the fictitious 2026-12-29 research desk."""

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


class Intake(Model):
    source: Literal["fixture"]
    date: Literal["2026-12-29"]
    at: Clock
    notes: list[IntakeNote]
    tasks: list[IntakeTask]
