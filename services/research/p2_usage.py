"""Read-only AI16 roll-up for a single closed synthetic plan.

Outcome and billing are different axes. A failed task can still incur cost.
One attempt per assigned item here. Inputs are the pre-registered roster and a
consistent snapshot of this plan's charges. There is no dispatch or mutation API.
"""

import re
from dataclasses import dataclass
from typing import Literal

from packages.contracts.research import ResearchCharge

type Channel = Literal["subscription", "metered"]
type Disposition = Literal["completed", "failed", "cancelled", "waiting"]
type Service = Literal["openai", "qwen", "deepseek"]

_SAFE = 2**53


def _amount(n: int) -> bool:
    return type(n) is int and 0 <= n < _SAFE


@dataclass(frozen=True, slots=True)
class Task:
    job: str
    service: Service
    channel: Channel
    outcome: Disposition
    reference_fen: int | None
    receipt: str | None

    def __post_init__(self) -> None:
        if (
            type(self.job) is not str
            or not self.job.strip()
            or self.service not in ("openai", "qwen", "deepseek")
            or self.channel not in ("subscription", "metered")
            or self.outcome not in ("completed", "failed", "cancelled", "waiting")
            or self.reference_fen is not None
            and not _amount(self.reference_fen)
        ):
            raise ValueError("任务、通道或对照金额无效")
        if self.channel == "subscription" and self.service != "openai":
            raise ValueError("当前练习只登记一条套餐路径")
        if self.outcome in ("completed", "failed"):
            if type(self.receipt) is not str or not self.receipt.strip():
                raise ValueError("已尝试的任务必须有独立的请求编号")
        elif self.receipt is not None:
            raise ValueError("本例因超限取消和延后的任务没有发出")


def _validate(item: Task, charge: ResearchCharge) -> None:
    if item.job != charge.job or item.receipt != charge.request:
        raise ValueError("任务与回执编号不符")
    if (
        charge.stage not in ("settled", "unknown", "sent")
        or (charge.actualFen is not None) != (charge.stage == "settled")
        or not _amount(charge.reservedFen)
        or charge.actualFen is not None
        and not _amount(charge.actualFen)
    ):
        raise ValueError("账务状态与金额不符")
    if item.channel == "subscription":
        if charge.reservedFen or charge.actualFen:
            raise ValueError("套餐路径出现额外计费，拒绝计入套餐覆盖")
        if item.outcome == "completed" and charge.stage != "settled":
            raise ValueError("未确认的用量不能算套餐完成")
    elif not charge.reservedFen:
        raise ValueError("按量演练需要已确认的费用上界")


def summarize(month: str, plan: int, tasks: tuple[Task, ...], ledger: list[ResearchCharge]) -> dict:
    if (
        type(plan) is not int
        or not 0 < plan < _SAFE
        or type(month) is not str
        or not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", month)
    ):
        raise ValueError("必须指定月度及计划")
    by_key: dict[str, ResearchCharge] = {}
    for charge in ledger:
        if charge.month != month or charge.plan != plan:
            raise ValueError("费用不属于本月计划")
        old = by_key.setdefault(charge.request, charge)
        if old != charge:
            raise ValueError("重复的账单快照不一致")
    if not tasks or len({item.job for item in tasks}) != len(tasks):
        raise ValueError("配置中有重复任务或缺少配置")
    counts = dict(subscription=0, metered=0, failed=0, cancelled=0, waiting=0)
    rows: list[dict] = []
    cost = failed = reserved = unresolved = excess = 0
    avoided: int | None = 0
    for task in tasks:
        category = task.channel if task.outcome == "completed" else task.outcome
        counts[category] += 1
        billed = None
        held = 0
        stage = "not_sent"
        credit = None
        if task.receipt is not None:
            found = by_key.pop(task.receipt, None)
            if found is None:
                raise ValueError("同一尝试被重复使用或回执缺失")
            _validate(task, found)
            stage = found.stage
            billed = found.actualFen
            if billed is None:
                unresolved += 1
                held = found.reservedFen
                reserved += held
            else:
                cost += billed
                excess += max(0, billed - found.reservedFen)
                if task.outcome == "failed":
                    failed += billed
            if category == "subscription":
                credit = task.reference_fen
                avoided = avoided + credit if avoided is not None and credit is not None else None
        rows.append(
            dict(
                job=task.job,
                service=task.service,
                category=category,
                stage=stage,
                actualFen=billed,
                heldFen=held,
                avoidedFen=credit,
            )
        )
    if by_key:
        raise ValueError("缺少原始任务的费用不能丢弃")
    if any(not _amount(n) for n in (cost, reserved, cost + reserved, avoided or 0)):
        raise ValueError("月度金额超出精确整数范围")
    return dict(
        month=month,
        plan=plan,
        assigned=len(tasks),
        counts=counts,
        rows=rows,
        attempts=counts["subscription"] + counts["metered"] + counts["failed"],
        settledFen=cost,
        failedFen=failed,
        excessFen=excess,
        heldFen=reserved,
        unresolved=unresolved,
        finalFen=None if unresolved else cost,
        avoidedFen=avoided,
    )
