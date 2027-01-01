"""Read-only, integer-fen projection of one plan. No access to a store or a client."""

import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

from packages.contracts.research import ResearchCharge, ResearchStatus

# No inference from price. These are declarations, not an authorization or a catalog.
ROUTES = ("openai-subscription", "deepseek-metered", "qwen-metered")
_LOCAL = {
    "queued": {None},
    "blocked": {None, "released"},
    "waiting": {"released"},
    "reserved": {"reserved"},
    "sent": {"sent"},
    "unknown": {"unknown"},
    "done": {"settled"},
    "rejected": {"settled"},
    "recovered": {"settled"},
    "cancelled": {None, "released", "unknown", "settled"},
}
_CLOUD = {
    "done": {"settled"},
    "rejected": {"settled", "unknown"},
    "cancelled": {None, "released", "unknown", "settled"},
    "waiting": {None, "reserved", "released", "sent", "unknown", "settled"},
}
_ACTIVE = {"reserved", "sent", "unknown"}


def _amount(value: int) -> int:
    if type(value) is not int or not 0 <= value < 2**53:
        raise ValueError("需要可精确核算的非负整数")
    return value


@dataclass(frozen=True)
class Assignment:
    job: str
    route: str
    stage: str
    attempts: int
    request: str | None
    # The local scheduler retains the last request only. Earlier holds must be released.
    # A multi-round cloud declaration identifies EVERY request in dispatch order.
    order: tuple[str, ...] | None = None


def _charges(entries: Iterable[ResearchCharge]) -> list[ResearchCharge]:
    unique: dict[str, ResearchCharge] = {}
    for c in entries:
        if (
            not _amount(c.plan)
            or not c.job.strip()
            or not c.request.strip()
            or not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", c.month)
            or c.stage not in _ACTIVE | {"released", "settled"}
            or (c.stage == "settled") != (c.actualFen is not None)
            or unique.setdefault(c.request, c) != c
        ):
            raise ValueError("请求归属、状态或账单快照冲突")
        _amount(c.reservedFen)
        if c.actualFen is not None:
            _amount(c.actualFen)
    return list(unique.values())


def _check(task: Assignment, entries: list[ResearchCharge]) -> None:
    by_request = {c.request: c for c in entries}
    current = by_request.get(task.request) if task.request is not None else None
    if (
        not task.job.strip()
        or _amount(task.attempts) != len(entries)
        or (task.request is not None and current is None)
    ):
        raise ValueError("请求归属或尝试数量与任务不一致")
    last = current.stage if current else None
    if task.route == "fixture":
        if (
            task.order is not None
            or last not in _LOCAL.get(task.stage, set())
            or any(c.stage != "released" and c is not current for c in entries)
        ):
            raise ValueError("演练任务有未完成的早期尝试或阶段冲突")
        return
    order = task.order
    if (
        task.route not in ROUTES
        or order is None
        or set(order) != set(by_request)
        or len(order) != len(entries)
        or task.request != (order[-1] if order else None)
        or last not in _CLOUD.get(task.stage, set())
    ):
        raise ValueError("通道、顺序或最后一次尝试与任务不一致")
    month = ""
    for key in order:
        item = by_request[key]
        if month > item.month or item is not current and item.stage in _ACTIVE:
            raise ValueError("账期倒退或上一轮仍在占用")
        month = item.month
        if task.route == "openai-subscription":
            if item.reservedFen or item.actualFen:
                raise ValueError("套餐尝试有另计金额")
        elif not item.reservedFen:
            raise ValueError("按量尝试缺少上界")


def _sum(entries: list[ResearchCharge]) -> dict:
    pending = [c for c in entries if c.stage in _ACTIVE]
    cost = _amount(sum(c.actualFen or 0 for c in entries))
    held = _amount(sum(c.reservedFen for c in pending))
    _amount(cost + held)
    released = [c for c in entries if c.stage == "released"]
    return dict(
        attempts=len(entries),
        dispatched=sum(c.stage in ("sent", "unknown", "settled") for c in entries),
        released=len(released),
        releasedFen=_amount(sum(c.reservedFen for c in released)),
        pending=len(pending),
        heldFen=held,
        settledFen=cost,
        finalFen=None if pending else cost,
        excessFen=sum(max(0, (c.actualFen or 0) - c.reservedFen) for c in entries),
    )


def project(
    plan: int, tasks: Iterable[Assignment], ledger: Iterable[ResearchCharge], *, include_older: bool
) -> dict:
    if not _amount(plan):
        raise ValueError("缺少计划")
    own: list[ResearchCharge] = []
    older: list[ResearchCharge] = []
    by_job: dict[str, list[ResearchCharge]] = defaultdict(list)
    months: dict[str, list[ResearchCharge]] = defaultdict(list)
    for charge in _charges(ledger):
        if charge.plan == plan:
            own.append(charge)
            by_job[charge.job].append(charge)
            months[charge.month].append(charge)
        elif include_older and charge.plan < plan and charge.stage == "unknown":
            older.append(charge)
        else:
            raise ValueError("混入其他计划")
    rows: list[dict] = []
    seen: set[str] = set()
    for task in tasks:
        if task.job in seen:
            raise ValueError("重复任务")
        seen.add(task.job)
        entries = by_job.pop(task.job, [])
        _check(task, entries)
        rows.append(dict(job=task.job, route=task.route, stage=task.stage, **_sum(entries)))
    if by_job:
        raise ValueError("存在无主回执")
    return dict(
        plan=plan,
        jobs=rows,
        months=[dict(month=k, **_sum(months[k])) for k in sorted(months)],
        olderPending=len(older),
        olderHeldFen=_sum(older)["heldFen"],
        **_sum(own),
    )


def local_statement(data: ResearchStatus, *, archived: bool = False) -> dict:
    tasks = []
    for job in data.plan.jobs:
        if (job.report is not None) != (job.stage == "done"):
            raise ValueError("报告与任务状态冲突")
        tasks.append(Assignment(job.id, "fixture", job.stage, job.attempts, job.request))
    return project(data.plan.id, tasks, data.charges, include_older=not archived)
