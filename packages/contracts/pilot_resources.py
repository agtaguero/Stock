"""Fixed result of the offline P2 built-in tool and allocation exercise."""

from typing import Literal, Self

from pydantic import model_validator

from packages.contracts.pilot_research import Count
from packages.contracts.research import Strict


class PilotResources(Strict):
    total: Count
    institution: Count
    a: Count
    b: Count
    c: Count
    d: Count
    initialFree: Count
    grantedE: Count
    remainingFree: Count
    comparisonBefore: Count
    comparisonAfter: Count
    concurrency: Count
    peakRunning: Count
    peakQueued: Count
    completed: Count
    cancelled: Count
    failed: Count
    unknown: Count
    duplicateBlocked: bool
    disabledBlocked: bool
    mode: Literal["builtins_only"]
    tool: Literal["loss_share"]
    resultBp: Count
    checks: list[Literal["code", "network", "write", "memory", "timeout"]]
    spentFen: Count
    externalRequests: Count

    @model_validator(mode="after")
    def check_fixture(self) -> Self:
        if (
            (self.total, self.institution, self.a, self.b, self.c, self.d)
            != (100, 10, 15, 15, 15, 10)
            or self.initialFree != self.total - self.institution - self.a - self.b - self.c - self.d
            or self.grantedE != 10
            or self.remainingFree != self.initialFree - self.grantedE
            or self.comparisonBefore != self.a + self.b + self.c
            or self.comparisonAfter != self.comparisonBefore
        ):
            raise ValueError("机构、团队、机动或受控比较的额度不符")
        if (
            (self.concurrency, self.peakRunning, self.peakQueued) != (2, 2, 2)
            or (self.completed, self.cancelled, self.failed, self.unknown) != (1, 1, 1, 1)
            or not self.duplicateBlocked
            or not self.disabledBlocked
            or self.checks != ["code", "network", "write", "memory", "timeout"]
            or self.resultBp != 2_500
            or self.spentFen
            or self.externalRequests
        ):
            raise ValueError("排队结果、只读工具或零外发限制不符")
        return self
