"""One durable transition per tick, including a boundary on either side of a mock send."""

from datetime import datetime, timedelta
from uuid import uuid4

from sqlalchemy.engine import Connection

from packages.contracts.research import ResearchJob, ResearchPlan
from services.foundation.storage import Conflict
from services.research import billing, policy, provider
from services.research.evidence import Delivery, accept, seal

# Synthetic receipts only. The live model/client and all external effects stay disabled.
MAX_FEN = 200
ACTUAL_FEN = 120


def stamp(at: datetime) -> str:
    return at.isoformat(timespec="milliseconds")


def log(db: Connection, p: ResearchPlan, now: str, text: str, op: str | None = None) -> None:
    db.exec_driver_sql(
        "INSERT INTO research_log(plan,time,text,operation) VALUES (?,?,?,?)", (p.id, now, text, op)
    )


def interrupt(db: Connection, p: ResearchPlan, now: str, *, cancel: bool = False) -> None:
    billing.interrupt(db, p.id, now)
    for job in p.jobs:
        if job.stage in ("done", "rejected"):
            continue
        if cancel:
            job.stage = "cancelled"
        elif job.stage == "reserved":
            job.stage = "queued"
            job.request = None
            log(db, p, now, "尚未发出，已释放预留。下次执行将重新核权。")
        elif job.stage == "sent":
            job.stage = "unknown"
            log(db, p, now, "已发出但结果不明，保留占用并等待核对，不自动重发。")
    if cancel:
        p.retryAt = None


def _complete(
    db: Connection, p: ResearchPlan, job: ResearchJob, feed: tuple[Delivery, ...], now: str
) -> str:
    if p.phase != "running" or job.stage not in ("sent", "recovered") or not job.request:
        raise Conflict("旧回执没有推进计划的权限")
    answer = provider.fixed(
        job.id, job.request, review=job.kind == "review", mismatch=p.options.scenario == "mismatch"
    )
    # A complete bill is independent of the right to use a model's answer.
    billing.settle(db, job.request, ACTUAL_FEN if p.options.permissions.pay else 0, now)
    try:
        provider.verify(job, feed[p.delivered - 1], answer)
        job.report = seal(job, feed, now)
    except ValueError:
        job.stage = "rejected"
        p.phase = "stopped"
        p.revision += 1
        return "回执未通过证据核验，停止研究。已核对模拟账单，未采用该回答。"
    job.stage = "done"
    if p.delivered == len(feed):
        p.phase = "completed"
        p.revision += 1
        return "复查完成，保留两版报告。没有待执行任务。"
    return "原报告已封存，等待后续公告。"


def _reserve(db: Connection, p: ResearchPlan, job: ResearchJob, at: datetime) -> str:
    now = stamp(at)
    request = uuid4().hex
    paid = p.options.permissions.pay
    try:
        billing.reserve(
            db,
            request,
            job.id,
            p.id,
            now,
            cap=p.options.budgetFen,
            maximum=MAX_FEN if paid else 0,
            valid_until=p.expires,
            paid=paid,
        )
    except Conflict as e:
        job.stage = "blocked"
        p.phase = "paused"
        p.revision += 1
        return str(e)
    job.attempts += 1
    job.request = request
    if job.kind == "initial" and job.attempts == 1 and p.options.scenario in ("limited", "startup"):
        billing.interrupt(db, p.id, now)
        job.stage = "waiting"
        p.retryAt = stamp(at + timedelta(seconds=5))
        issue = "模拟限流" if p.options.scenario == "limited" else "模拟启动失败"
        return f"{issue}，未发出，已释放预留。等待后台重试。"
    job.stage = "reserved"
    return "已核对本地许可并预留模拟费用，准备生成固定回执。"


def advance(
    db: Connection, p: ResearchPlan, feed: tuple[Delivery, ...], at: datetime
) -> str | None:
    """Run strictly in feed order. A correction cannot overtake its original report."""
    now = stamp(at)
    if p.phase != "running":
        return None
    if reason := policy.blocked(p.options, p.location, int(at.timestamp())):
        interrupt(db, p, now)
        p.phase = "paused"
        p.revision += 1
        return reason
    job = next((j for j in p.jobs if j.stage != "done"), None)
    if not job:
        event = feed[p.delivered]
        if event.replaces:
            # This distinct catalogue-only event is visible by the correction's
            # cutoff, but the fixture grants no body or model usage.
            log(
                db,
                p,
                now,
                "另有一条只读公告目录，缺少可核实的财务数值。跳过立题，未取原文、未外发。",
            )
        result = accept(p.id, p.jobs, event)
        p.delivered += 1
        return {
            "initial": "首次收到青禾制造三季报，A 队立题核对归母净利润。",
            "duplicate": f"第 {p.delivered} 次投递与原公告相同，未重复立题。",
            "review": "收到更正，关联原课题，开始一次复查。",
        }[result]
    if job.stage == "waiting":
        if p.retryAt and p.retryAt > now:
            return None
        p.retryAt = None
        job.stage = "queued"
    if job.stage in ("queued", "blocked"):
        return _reserve(db, p, job, at)
    if job.stage == "reserved" and job.request:
        try:
            billing.mark_sent(db, job.request, now)
        except Conflict as exc:
            interrupt(db, p, now)
            p.phase = "paused"
            p.revision += 1
            return str(exc)
        job.stage = "sent"
        return "正在核验固定回执。资料只在本地复算，未发往模型。"
    if job.stage == "recovered":
        return _complete(db, p, job, feed, now)
    if job.stage == "sent" and job.request:
        if (
            job.kind == "initial"
            and job.attempts == 1
            and p.options.scenario in ("unknown", "partial")
        ):
            interrupt(db, p, now)
            issue = "只收到部分回答" if p.options.scenario == "partial" else "模拟发送结果不明"
            return f"{issue}，结果不能采用。保留占用，请先核对回执。"
        return _complete(db, p, job, feed, now)
    return None


def reconcile(db: Connection, p: ResearchPlan, now: str, operation: str) -> tuple[bool, str]:
    """Resolve saved mock receipts. No provider call, retries or trusted client amount."""
    pending = [c for c in billing.charges(db, p.id) if c.stage == "unknown"]
    if not pending:
        raise Conflict("当前没有待核回执")
    recovered = False
    for charge in pending:
        actual = ACTUAL_FEN if charge.reservedFen else 0
        billing.settle(db, charge.request, actual, now)
        if charge.plan != p.id:
            # Preserve the stopped plan and its report. Attribute the late bill
            # to the original job as well as the command that settled it.
            db.exec_driver_sql(
                "INSERT INTO research_log(plan,time,text,operation) VALUES (?,?,?,?)",
                (
                    charge.plan,
                    now,
                    f"计划 #{p.id} 核对了任务 {charge.job} 的迟到回执。"
                    f"计入 {charge.month}，结算 {actual} 模拟分。原任务没有恢复。",
                    operation,
                ),
            )
            continue
        for job in p.jobs:
            if (
                job.stage == "unknown"
                and job.request == charge.request
                and p.phase in ("paused", "running")
            ):
                # An independent, complete local receipt was recovered. A later tick rechecks
                # the plan authority before accepting the evidence. No dispatch is repeated.
                recovered = True
                job.stage = "recovered"
    if recovered:
        return True, "已核对本地完整回执。研究须在获准运行后再验证证据。"
    return False, "只核对了模拟账单。原计划保持结束，未采用迟到的结果。"
