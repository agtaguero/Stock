"""Fixed, fictional B-team replay for the personal-research pilot."""

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from packages.contracts.research import Strict

type CloudProvider = Literal["openai", "deepseek", "qwen"]
type CloudScenario = Literal[
    "normal", "no_key", "quota", "tool_denied", "stopped", "revoked", "duplicate", "timeout"
]
type Count = Annotated[int, Field(ge=0, le=2**53 - 1)]


class PilotStep(Strict):
    phase: str
    message: str


class PilotCloud(Strict):
    provider: CloudProvider
    scenario: CloudScenario
    status: Literal["completed", "paused", "stopped", "revoked", "pending"]
    reason: str
    model: str
    requests: Count
    toolCalls: Count
    remaining: Count
    allowance: Count
    pending: Count
    usageTokens: Count
    duplicateReceipts: Count
    spentFen: Literal[0]
    externalRequests: Literal[0]
    localFallback: Literal[False]
    steps: list[PilotStep]


class PilotCost(Strict):
    name: str
    bp: Count


class PilotSensitivity(Strict):
    costBp: Count
    netBp: int
    excessBp: int


class PilotSample(Strict):
    id: str
    symbol: str
    signalDate: str
    availableAt: str
    entryDate: str
    exitDate: str
    entryFen: Count
    exitFen: Count
    benchmarkEntryFen: Count
    benchmarkExitFen: Count
    volumeShares: Count
    baseShares: Count
    grossBp: int
    netBp: int
    benchmarkBp: int


class PilotVersion(Strict):
    version: str
    parent: str | None
    status: Literal["failed", "blocked", "waiting"]
    reason: str


class PilotStudy(Strict):
    strategyId: str
    symbol: str
    hypothesis: str
    signal: str
    frozenAt: str
    validUntil: str
    benchmark: str
    failureRule: str
    snapshot: str
    program: str
    universe: list[str]
    grossBp: int
    costBp: Count
    netBp: int
    benchmarkBp: int
    excessBp: int
    verified: bool
    status: Literal["failed"]
    orderCount: Literal[0]
    costs: list[PilotCost]
    sensitivity: list[PilotSensitivity]
    samples: list[PilotSample]
    lineage: list[PilotVersion]


class PilotTeam(Strict):
    team: Literal["A", "B", "C", "D"]
    role: str
    provider: CloudProvider
    status: Literal["sealed", "reproduced", "absent"]
    decision: str
    sealedAt: str | None


class PilotIsolation(Strict):
    cIndependent: bool
    dReproduced: bool
    reuseBlocked: bool
    holdoutReads: Count
    privateReadBlocked: bool
    disclosureAt: str


class PilotResearch(Strict):
    cloud: PilotCloud
    study: PilotStudy
    teams: list[PilotTeam]
    isolation: PilotIsolation

    @model_validator(mode="after")
    def check_totals(self) -> Self:
        study = self.study
        if (
            study.costBp != sum(cost.bp for cost in study.costs)
            or study.netBp != study.grossBp - study.costBp
            or study.excessBp != study.netBp - study.benchmarkBp
            or study.excessBp >= 0
            or not study.samples
        ):
            raise ValueError("复算金额或失败条件不一致")
        if [item.team for item in self.teams] != ["A", "B", "C", "D"] or self.teams[
            2
        ].provider == "openai":
            raise ValueError("团队或独立模型通道不符")
        return self
