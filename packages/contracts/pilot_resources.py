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


class ImpactLimits(Strict):
    """A completed prefix, at most one failure, then only skipped entries."""

    version: Literal["B-IMPACT/1"]
    state: Literal["verified", "incomplete"]
    outcomes: list[
        Literal[
            "verified",
            "denied",
            "timeout",
            "memory",
            "unavailable",
            "invalid",
            "supervisor",
            "exit",
            "skipped",
        ]
    ]
    b: list[Count]
    d: list[Count]
    boundaries: Count
    revoked: bool

    @model_validator(mode="after")
    def check_report(self) -> Self:
        expected = ["verified", "verified", "memory", "timeout", "denied"]
        if len(self.outcomes) != len(expected):
            raise ValueError("应记录五项复核")
        done = 0
        for found, want in zip(self.outcomes, expected, strict=True):
            if found != want:
                if found not in {"unavailable", "invalid", "supervisor", "exit"} or any(
                    rest != "skipped" for rest in self.outcomes[done + 1 :]
                ):
                    raise ValueError("首个失败后必须停止复核")
                break
            done += 1
        if (
            (self.state == "verified") != (done == 5)
            or self.revoked != (done == 5)
            or self.b != ([40, 60, 80, 74, 94, 114] if done else [])
            or self.d != ([40, 60, 80, 78, 98, 118] if done >= 2 else [])
            or self.boundaries != (14 if done else 0)
        ):
            raise ValueError("固定样例、边界或停用状态不符")
        return self
