"""A single fictional day of call allocation. Not a monetary or account ledger."""

import sys
from collections import Counter
from dataclasses import dataclass, replace
from threading import RLock
from typing import Literal

from services.research.pilot_tools import (
    Operator,
    Refusal,
    Refused,
    ToolLimits,
    require_operator,
    run_builtin,
)

type Owner = Literal["institution", "A", "B", "C", "D", "E"]
type Phase = Literal["queued", "running", "completed", "cancelled", "failed", "unknown"]
DAILY_TOTAL = 100
FIXED_ALLOWANCES: tuple[tuple[Owner, int], ...] = (
    ("institution", 10),
    ("A", 15),
    ("B", 15),
    ("C", 15),
    ("D", 10),
)
_COMPARISON = ("A", "B", "C")
INSTITUTION_SLOTS = 2


class Rejected(ValueError):
    """The request has no authority to consume or change the allocation."""


@dataclass(frozen=True, slots=True)
class Request:
    key: int
    owner: Owner
    tool: Operator
    limits: ToolLimits = ToolLimits()
    comparison: bool = False

    def __post_init__(self) -> None:
        require_operator(self.tool)
        if (
            type(self.key) is not int
            or not 0 < self.key <= 2**53 - 1
            or type(self.owner) is not str
            or self.owner not in ("institution", "A", "B", "C", "D", "E")
            or type(self.limits) is not ToolLimits
            or type(self.comparison) is not bool
            or self.comparison != (self.owner in _COMPARISON)
            or (self.comparison and self.limits != ToolLimits())
        ):
            raise Rejected("任务标识、预算用途或比较条件不符")


@dataclass(frozen=True, slots=True)
class Entry:
    request: Request
    phase: Phase
    result_bp: int | None = None
    reason: Refusal | Literal["internal"] | None = None


class DailyQueue:
    """One process, one simulated day. An unknown call retains both its count and slot."""

    def __init__(self) -> None:
        self._lock = RLock()
        self._limits = dict(FIXED_ALLOWANCES)
        self._jobs: dict[int, Entry] = {}
        self._disabled: set[Owner] = set()
        self._unconfirmed: dict[int, Entry] = {}
        self._peak_running = self._peak_queued = 0

    def allowance(self, owner: Owner) -> int:
        with self._lock:
            return self._limits.get(owner, 0)

    def available(self, owner: Owner) -> int:
        with self._lock:
            if owner in self._disabled:
                return 0
            return self.allowance(owner) - sum(
                e.request.owner == owner and e.phase != "cancelled" for e in self._jobs.values()
            )

    @property
    def free(self) -> int:
        with self._lock:
            return DAILY_TOTAL - sum(self._limits.values())

    @property
    def comparison(self) -> int:
        with self._lock:
            return sum(self._limits[k] for k in _COMPARISON)

    def grant(self, owner: Owner, units: int) -> bool:
        """E's sole allocation for this day. Replays cannot increase its size."""
        with self._lock:
            if (
                type(owner) is not str
                or owner != "E"
                or owner in self._disabled
                or type(units) is not int
                or units < 1
            ):
                raise Rejected("只可从机动额度为未停用的 E 队申请")
            if self._limits.get(owner) == units:
                return False
            if owner in self._limits or units > self.free:
                raise Rejected("机动额度不足或已分配，推迟新增申请")
            self._limits[owner] = units
            return True

    def submit(self, request: Request) -> Entry:
        with self._lock:
            if type(request) is not Request:
                raise Rejected("仅接收已核对的固定任务")
            old = self._jobs.get(request.key)
            if old:
                if old.request != request:
                    raise Rejected("相同操作号不能修改团队或计算内容")
                return old
            if not self.available(request.owner):
                raise Rejected("该团队已停用、未分配或可用次数不足")
            entry = Entry(request, "queued")
            self._jobs[request.key] = entry
            self._peak_queued = max(self._peak_queued, self.counts()["queued"])
            return entry

    def counts(self) -> Counter[Phase]:
        with self._lock:
            return Counter(j.phase for j in self._jobs.values())

    @property
    def peaks(self) -> tuple[int, int]:
        with self._lock:
            return self._peak_running, self._peak_queued

    def dispatch(self) -> Entry | None:
        """Take the earliest non-cancelled request, only when a slot is provably free."""
        with self._lock:
            counts = self.counts()
            occupied = counts["running"] + counts["unknown"]
            if occupied >= INSTITUTION_SLOTS:
                return None
            for job in self._jobs.values():
                if job.phase == "queued" and job.request.owner not in self._disabled:
                    active = replace(job, phase="running")
                    self._jobs[job.request.key] = active
                    self._peak_running = max(self._peak_running, counts["running"] + 1)
                    return active
            return None

    def _entry(self, request: Request) -> Entry:
        if type(request) is not Request:
            raise Rejected("仅接收已核对的固定任务")
        entry = self._jobs.get(request.key)
        if not entry or entry.request != request:
            raise Rejected("该操作与登记任务不符")
        return entry

    def cancel(self, request: Request) -> Entry:
        """Only a never-dispatched request can release its count."""
        with self._lock:
            job = self._entry(request)
            if job.phase == "queued":
                job = replace(job, phase="cancelled")
            elif job.phase == "running":
                job = replace(job, phase="unknown")
            self._jobs[request.key] = job
            return job

    def disable(self, owner: Owner) -> None:
        with self._lock:
            if owner not in self._limits:
                raise Rejected("团队未登记")
            self._disabled.add(owner)
            for job in self._jobs.values():
                if job.request.owner == owner:
                    self.cancel(job.request)

    def execute(self, request: Request, *, lose_receipt: bool = False) -> Entry:
        # The clock models concurrent reservations. Each four-integer operation is
        # executed under the same lock as the final authority/duplicate check.
        with self._lock:
            job = self._entry(request)
            if type(lose_receipt) is not bool:
                raise Rejected("回执选项无效")
            if job.phase != "running" or request.owner in self._disabled:
                raise Rejected("该请求不可重复执行或团队已停用")
            try:
                value = run_builtin(request.tool, request.limits)
                end = replace(job, phase="completed", result_bp=value)
            except Refused as exc:
                end = replace(job, phase="failed", reason=exc.code)
            except MemoryError:
                end = replace(job, phase="failed", reason="memory")
            except TimeoutError:
                end = replace(job, phase="failed", reason="timeout")
            except (ArithmeticError, ValueError, RuntimeError):
                # A calculation error is terminal. Never publish the exception text.
                end = replace(job, phase="failed", reason="internal")
            if lose_receipt:
                self._unconfirmed[request.key] = replace(end, result_bp=None)
                end = replace(job, phase="unknown")
            self._jobs[request.key] = end
            return end

    def reconcile(self, request: Request) -> Entry:
        """Record an existing late synthetic receipt, never re-execute or adopt its output."""
        with self._lock:
            job = self._entry(request)
            late = self._unconfirmed.pop(request.key, None)
            if late is None:
                return job
            self._jobs[request.key] = late
            return late


def _denials() -> list[Refusal]:
    checks: list[Refusal] = []
    for denied in ("code", "network", "write"):
        try:
            require_operator(denied)
        except Refused as exc:
            checks.append(exc.code)
        else:
            raise RuntimeError("越权工具未被阻止")
    for bounds in (ToolLimits(input_bytes=15), ToolLimits(wall_ns=0)):
        try:
            run_builtin("loss_share", bounds)
        except Refused as exc:
            checks.append(exc.code)
        else:
            raise RuntimeError("工具上限未生效")
    return checks


def run_resources() -> dict:
    """Replay one closed exercise. No caller-supplied tool text or mutable input."""
    queue = DailyQueue()
    initial, comparison = queue.free, queue.comparison
    queue.grant("E", 10)
    d = Request(1, "D", "loss_share")
    org = Request(2, "institution", "mean_excess", ToolLimits(input_bytes=15))
    e1 = Request(3, "E", "mean_excess")
    e2 = Request(4, "E", "loss_share")
    for task in (d, org):
        queue.submit(task)
        queue.dispatch()
    queue.submit(e1)
    queue.submit(e2)
    if queue.dispatch() is not None:
        raise RuntimeError("并发上限未生效")
    queue.cancel(e2)
    completed = queue.execute(d)
    queue.dispatch()
    queue.execute(org)
    missing = queue.execute(e1, lose_receipt=True)
    duplicate = queue.submit(e1)
    try:
        queue.execute(e1)
    except Rejected:
        duplicate_blocked = (
            duplicate == missing and duplicate.phase == "unknown" and queue.available("E") == 9
        )
    else:
        raise RuntimeError("待核任务被重复执行")
    queue.disable("E")
    try:
        queue.submit(Request(5, "E", "loss_share"))
    except Rejected:
        disabled = True
    else:
        raise RuntimeError("停用后的任务仍获准排队")
    running, queued = queue.peaks
    counts = queue.counts()
    return dict(
        total=DAILY_TOTAL,
        institution=queue.allowance("institution"),
        a=queue.allowance("A"),
        b=queue.allowance("B"),
        c=queue.allowance("C"),
        d=queue.allowance("D"),
        initialFree=initial,
        grantedE=queue.allowance("E"),
        remainingFree=queue.free,
        comparisonBefore=comparison,
        comparisonAfter=queue.comparison,
        concurrency=INSTITUTION_SLOTS,
        peakRunning=running,
        peakQueued=queued,
        completed=counts["completed"],
        cancelled=counts["cancelled"],
        failed=counts["failed"],
        unknown=counts["unknown"],
        duplicateBlocked=duplicate_blocked,
        disabledBlocked=disabled,
        mode="builtins_only",
        tool=d.tool,
        resultBp=completed.result_bp,
        checks=_denials(),
        spentFen=0,
        externalRequests=0,
    )


def run_resources_worker() -> dict:
    """Only the existing disposable --worker may change its own soft resource limits."""
    if sys.argv[1:] != ["--worker"]:
        raise RuntimeError("需通过受控计算进程运行")
    if sys.platform != "linux":
        return run_resources()

    import resource
    from math import ceil
    from time import process_time

    # This is defense in depth for the static operators, not an untrusted-code sandbox.
    caps = (
        (resource.RLIMIT_CPU, ceil(process_time()) + 2),
        (resource.RLIMIT_AS, 512 * 1024 * 1024),
        (resource.RLIMIT_FSIZE, 0),
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_NPROC, 0),
    )
    previous: list[tuple[int, tuple[int, int]]] = []
    try:
        for key, cap in caps:
            soft, hard = resource.getrlimit(key)
            if soft == resource.RLIM_INFINITY or soft > cap:
                resource.setrlimit(key, (cap, hard))
                previous.append((key, (soft, hard)))
        return run_resources()
    finally:
        for key, old in reversed(previous):
            resource.setrlimit(key, old)
