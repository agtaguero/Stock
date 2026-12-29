"""Versioned, prewritten replies for an offline dry run.

The adapter has no prompt, credentials, network client, tools or billing authority.
No values are read from the market service to construct a reply. An independent
verifier must check the reply against that service before writing a conclusion.
"""

from dataclasses import dataclass, replace
from datetime import datetime

from packages.contracts.research import ResearchJob
from services.research.evidence import MODEL, TOOL, Delivery, Evidence

ORIGINAL = Evidence(
    "fixture",
    "DEMO05",
    "2026-09-30",
    "归母净利润",
    "分",
    22_150_000_000,
    1,
    datetime.fromisoformat("2026-10-28T16:15:08+08:00"),
)
CORRECTION = replace(
    ORIGINAL,
    value=18_500_000_000,
    revision=2,
    available=datetime.fromisoformat("2026-12-29T11:12:08+08:00"),
)


@dataclass(frozen=True)
class Reply:
    job: str
    request: str
    event: str
    claim: Evidence
    model: str = MODEL
    tool: str = TOOL
    complete: bool = True


def fixed(job: str, request: str, *, review: bool, mismatch: bool = False) -> Reply:
    """The selectors identify a local test case. No disclosure is supplied as model input."""
    claim = CORRECTION if review else ORIGINAL
    event = f"fixture/DEMO05/financial/2026-09-30/归母净利润/{claim.revision}"
    if mismatch:
        claim = replace(claim, unit="万元")
    return Reply(job, request, event, claim)


def verify(job: ResearchJob, event: Delivery, answer: Reply) -> None:
    if (
        not job.request
        or job.stage not in ("sent", "recovered")
        or job.request != answer.request
        or job.id != answer.job
        or job.eventId != answer.event
        or event.event_id != answer.event
        or answer.model != MODEL
        or answer.tool != TOOL
        or answer.complete is not True
    ):
        raise ValueError("回执与本轮请求、事件、模型或工具不匹配")
    event.evidence.verify(answer.claim, datetime.fromisoformat(job.cutoff))
