"""Simulation only. All mutations run in the scheduler's BEGIN IMMEDIATE transaction."""

from sqlalchemy.engine import Connection

from packages.contracts.research import ResearchBalance, ResearchCharge
from services.foundation.storage import Conflict


def balance(db: Connection, month: str, cap: int) -> ResearchBalance:
    # Pending receipts stay in the available-budget calculation even across months.
    reserved, sent, unknown, settled, excess, count = db.exec_driver_sql(
        """SELECT
          COALESCE(SUM(CASE WHEN stage='reserved' THEN reservedFen END),0),
          COALESCE(SUM(CASE WHEN stage='sent' THEN reservedFen END),0),
          COALESCE(SUM(CASE WHEN stage='unknown' THEN reservedFen END),0),
          COALESCE(SUM(CASE WHEN stage='settled' AND month=? THEN actualFen END),0),
          COALESCE(SUM(CASE WHEN actualFen>reservedFen THEN actualFen-reservedFen END),0),
          COUNT(CASE WHEN stage='unknown' THEN 1 END)
        FROM research_charges""",
        (month,),
    ).one()
    return ResearchBalance(
        month=month,
        capFen=cap,
        reservedFen=reserved,
        sentFen=sent,
        unknownFen=unknown,
        settledFen=settled,
        remainingFen=max(0, cap - reserved - sent - unknown - settled),
        excessFen=excess,
        frozen=excess > 0,
        unresolved=count,
    )


def charges(db: Connection, plan: int, *, include_pending: bool = True) -> list[ResearchCharge]:
    return [
        ResearchCharge.model_validate(row)
        for row in db.exec_driver_sql(
            """SELECT * FROM research_charges WHERE plan=? OR (? AND stage='unknown')
        ORDER BY rowid DESC""",
            (plan, include_pending),
        ).mappings()
    ]


def reserve(
    db: Connection,
    request: str,
    job: str,
    plan: int,
    now: str,
    *,
    cap: int,
    maximum: int | None,
    valid_until: str | None,
    paid: bool,
) -> None:
    if type(maximum) is not int or maximum < 0 or not valid_until or now >= valid_until:
        raise Conflict("模拟报价缺失、过期或没有费用上界")
    if not paid and maximum:
        raise Conflict("未授权模拟计费")
    previous = db.exec_driver_sql(
        "SELECT job,plan,reservedFen FROM research_charges WHERE request=?", (request,)
    ).first()
    if previous:
        if tuple(previous) != (job, plan, maximum):
            raise Conflict("重复请求与原预留不一致")
        return
    if paid:
        limits = balance(db, now[:7], cap)
        if limits.frozen or cap <= 0 or limits.remainingFen < maximum:
            raise Conflict("模拟月预算不足或已冻结，未发出请求")
    db.exec_driver_sql(
        """INSERT INTO research_charges
        VALUES (?,?,?,?,'reserved',?,NULL,?)""",
        (request, job, plan, now[:7], maximum, now),
    )


def mark_sent(db: Connection, request: str, now: str) -> None:
    # The billing month is fixed by dispatch. A reservation alone never grants a send.
    row = db.exec_driver_sql(
        "SELECT reservedFen FROM research_charges WHERE request=? AND stage='reserved'", (request,)
    ).first()
    if row and row.reservedFen > 0 and balance(db, now[:7], 0).frozen:
        raise Conflict("实际模拟账单超出预留，已冻结新增付费")
    result = db.exec_driver_sql(
        "UPDATE research_charges SET stage='sent',month=?,updated=? WHERE request=? AND stage='reserved'",
        (now[:7], now, request),
    )
    if result.rowcount != 1:
        raise Conflict("该请求不在待发送状态，禁止重发")


def interrupt(db: Connection, plan: int, now: str) -> None:
    # Unsent holds are released. A send without a final receipt must not be retried.
    db.exec_driver_sql(
        """UPDATE research_charges
          SET stage=CASE WHEN stage='reserved' THEN 'released' ELSE 'unknown' END,updated=?
          WHERE plan=? AND stage IN ('reserved','sent')""",
        (now, plan),
    )


def settle(db: Connection, request: str, actual: int, now: str) -> bool:
    """Account for a receipt once, including receipts arriving *after* cancellation."""
    if type(actual) is not int or not 0 <= actual < 2**53:
        raise Conflict("回执金额应为非负整数分")
    old = db.exec_driver_sql(
        "SELECT stage,actualFen FROM research_charges WHERE request=?", (request,)
    ).first()
    if old is not None and old.stage == "settled":
        if old.actualFen != actual:
            raise Conflict("同一请求的两张账单金额不同")
        return False
    if not old or old.stage not in ("sent", "unknown"):
        raise Conflict("没有可核对的已发送请求")
    db.exec_driver_sql(
        "UPDATE research_charges SET stage='settled',actualFen=?,updated=? WHERE request=?",
        (actual, now, request),
    )
    return True
