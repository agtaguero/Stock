"""Fixed, fictional B-team replay for the personal-research pilot."""

from collections import Counter
from typing import Annotated, Literal, Self

from pydantic import BeforeValidator, Field, model_validator

from packages.contracts.research import Strict

type CloudProvider = Literal["openai", "deepseek", "qwen"]
type CloudScenario = Literal[
    "normal", "no_key", "quota", "tool_denied", "stopped", "revoked", "duplicate", "timeout"
]
type Count = Annotated[int, Field(ge=0, le=2**53 - 1)]


def _zero(value: object) -> int:
    # Pydantic literal matching alone admits False or 0.0 as the integer 0.
    if type(value) is not int or value != 0:
        raise ValueError("仅允许整数零")
    return value


def _disabled(value: object) -> bool:
    if value is not False:
        raise ValueError("本地回退必须关闭")
    return value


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
    spentFen: Annotated[Literal[0], BeforeValidator(_zero)]
    externalRequests: Annotated[Literal[0], BeforeValidator(_zero)]
    localFallback: Annotated[Literal[False], BeforeValidator(_disabled)]
    steps: list[PilotStep]

    @model_validator(mode="after")
    def check_usage(self) -> Self:
        if (
            self.model != f"{self.provider}-synthetic-b1"
            or not self.steps
            or self.requests > 2
            or self.remaining + self.requests != self.allowance
            or self.toolCalls > min(1, self.requests)
            or self.pending > self.requests
            or (self.status == "pending" and not self.pending)
            or (self.requests > self.pending) != (self.usageTokens > 0)
            or (
                self.status == "completed"
                and (self.requests, self.toolCalls, self.pending) != (2, 1, 0)
            )
            or self.duplicateReceipts > self.requests
        ):
            raise ValueError("合成用量或通道状态不一致")
        return self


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
    orderCount: Annotated[Literal[0], BeforeValidator(_zero)]
    costs: list[PilotCost]
    sensitivity: list[PilotSensitivity]
    samples: list[PilotSample]
    lineage: list[PilotVersion]

    @model_validator(mode="after")
    def check_totals(self) -> Self:
        if (
            not self.verified
            or len(self.samples) != 6
            or len({row.id for row in self.samples}) != 6
            or len(set(self.universe)) != 3
            or self.symbol not in self.universe
            or Counter(row.symbol for row in self.samples) != {k: 2 for k in self.universe}
            or self.costBp != sum(cost.bp for cost in self.costs)
            or self.netBp != self.grossBp - self.costBp
            or self.excessBp != self.netBp - self.benchmarkBp
            or self.excessBp >= 0
            or sum(s.grossBp for s in self.samples) != 6 * self.grossBp
            or sum(s.benchmarkBp for s in self.samples) != 6 * self.benchmarkBp
            or [v.status for v in self.lineage] != ["failed", "blocked", "waiting"]
        ):
            raise ValueError("试点样本、复算金额、失败条件或版本不一致")
        for row in self.samples:
            if (
                min(row.entryFen, row.exitFen, row.benchmarkEntryFen, row.benchmarkExitFen) < 1
                or row.baseShares < 1
                or row.volumeShares < 2 * row.baseShares
                or row.grossBp * row.entryFen != (row.exitFen - row.entryFen) * 10_000
                or row.benchmarkBp * row.benchmarkEntryFen
                != (row.benchmarkExitFen - row.benchmarkEntryFen) * 10_000
                or row.grossBp - self.costBp != row.netBp
            ):
                raise ValueError("样本金额、成交量或基准不一致")
        if not self.sensitivity or any(
            r.netBp != self.grossBp - r.costBp or r.excessBp != r.netBp - self.benchmarkBp
            for r in self.sensitivity
        ):
            raise ValueError("成本敏感性复算不一致")
        return self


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
    def check_teams(self) -> Self:
        if (
            [item.team for item in self.teams] != ["A", "B", "C", "D"]
            or self.teams[2].provider == "openai"
            or self.teams[3].status != "reproduced"
            or any(t.status == "reproduced" for t in self.teams[:3])
            or any((t.sealedAt is None) != (t.status == "absent") for t in self.teams)
            or self.isolation.holdoutReads != 1
            or not self.isolation.reuseBlocked
            or not self.isolation.dReproduced
            or not self.isolation.privateReadBlocked
        ):
            raise ValueError("团队隔离或独立复核不符")
        return self
