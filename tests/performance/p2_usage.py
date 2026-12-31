"""AI15 and AI16. A pre-registered monthly rollover, only synthetic bills."""

import argparse
import json
from contextlib import closing
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy.engine import Connection

from services.foundation.storage import Conflict, Store
from services.research import billing
from services.research.estimate import WORK, estimate
from services.research.p2_usage import Task, summarize
from tests.performance.p2_recovery import NEXT, PRE, SENT, UNTIL

TARGET = Path(__file__).resolve().parents[2] / "docs/evidence/p2/usage.json"
PLAN = 16
CAP = 400
MONTH = PRE[:7]
# Each item has at most one attempt in this deliberately small separate scenario.
# Package work is a zero-incremental-cost attempt with its *own* comparison.
TASKS = (
    Task("B 开发", "openai", "subscription", "completed", 100, "s-1"),
    Task("总监", "openai", "subscription", "completed", 80, "s-2"),
    Task("C 决策", "deepseek", "metered", "completed", 140, "m-1"),
    Task("C、D 反方", "qwen", "metered", "completed", 110, "m-2"),
    Task("D 复现", "deepseek", "metered", "failed", 60, "m-3"),
    Task("A 定稿", "openai", "subscription", "failed", 90, "s-3"),
    Task("A 取证", "qwen", "metered", "failed", 100, "m-4"),
    Task("公共整理 1", "deepseek", "metered", "cancelled", 90, None),
    Task("公共整理 2", "deepseek", "metered", "cancelled", 90, None),
    Task("C 复查 1", "qwen", "metered", "waiting", 90, None),
    Task("C 复查 2", "qwen", "metered", "waiting", 90, None),
    Task("C 复查 3", "qwen", "metered", "waiting", 90, None),
)
CHARGES = {
    "s-1": (0, 0),
    "s-2": (0, 0),
    "s-3": (0, 0),
    "m-1": (150, 120),
    "m-2": (130, 90),
    "m-3": (60, 25),
    "m-4": (100, 75),
}
LATE = "m-4"


def _trial(batch: int, **kwargs) -> dict:
    selected, amount = estimate(batch, **kwargs)
    return dict(selected=selected, estimatedFen=None if amount is None else int(amount * 100))


def estimates() -> dict:
    return dict(
        tasks=sum(w.count for w in WORK),
        roles=[dict(role=w.role, count=w.count, batch=w.batch) for w in WORK],
        batches=[_trial(i) for i in range(5)],
        half=_trial(3, fraction=Decimal("0.5")),
        metered=_trial(3, paid_alternative=True),
        unquoted=_trial(3, rates={}),
    )


def _prepare(db: Connection) -> None:
    blocked = 0
    for i, item in enumerate(TASKS):
        key = item.receipt or f"denied-{i}"
        maximum, actual = CHARGES[key] if item.receipt else (100, 0)
        try:
            billing.reserve(
                db,
                key,
                item.job,
                PLAN,
                PRE,
                cap=CAP,
                maximum=maximum,
                valid_until=UNTIL,
                paid=maximum > 0,
            )
        except Conflict:
            if item.receipt or billing.balance(db, MONTH, CAP).remainingFen >= maximum:
                raise
            blocked += 1
            continue
        if not item.receipt:
            raise RuntimeError("超限任务获得模拟预留")
        billing.mark_sent(db, key, SENT)
        if key != LATE:
            billing.settle(db, key, actual, SENT)
    if blocked != 5:
        raise RuntimeError("超限拦截数有变")
    billing.interrupt(db, PLAN, NEXT)


def _compare(db: Connection) -> dict:
    rows = billing.charges(db, PLAN, include_pending=False)
    report = summarize(MONTH, PLAN, TASKS, rows)
    balance = billing.balance(db, MONTH, CAP)
    if (
        report["settledFen"] != balance.settledFen
        or report["heldFen"] != balance.unknownFen
        or report["unresolved"] != balance.unresolved
    ):
        raise RuntimeError("月度明细与费用账户不一致")
    return dict(
        **report,
        remainingFen=balance.remainingFen,
        nextMonthHeldFen=billing.balance(db, NEXT[:7], CAP).unknownFen,
    )


def run(folder: Path) -> dict:
    with closing(Store(folder, [])) as original, original.transaction() as db:
        _prepare(db)
        before = _compare(db)
    with closing(Store(folder, [])) as store, store.transaction() as db:
        if _compare(db) != before or not billing.settle(db, LATE, CHARGES[LATE][1], NEXT):
            raise RuntimeError("不能核对次月迟到的用量")
        after = _compare(db)
    with closing(Store(folder, [])) as reopened, reopened.transaction() as db:
        writes = db.exec_driver_sql("SELECT total_changes()").scalar_one()
        for key, (_, billed) in CHARGES.items():
            if billing.settle(db, key, billed, NEXT):
                raise RuntimeError("重复回执改变结算")
        for _ in range(2):
            if _compare(db) != after:
                raise RuntimeError("重复计算月报改变了结果")
        if db.exec_driver_sql("SELECT total_changes()").scalar_one() != writes:
            raise RuntimeError("重复月报包含写入")
    return dict(
        capFen=CAP,
        before=before,
        after=after,
        duplicates=len(CHARGES),
        estimates=estimates(),
        replayWrites=0,
        realSpentFen=0,
        externalRequests=0,
        portfolioEntries=0,
        allocationChanges=0,
        localFallback=False,
    )


def render() -> str:
    with TemporaryDirectory() as tmp:
        result = run(Path(tmp))
    return json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if TARGET.is_symlink():
        raise ValueError("不能使用链接文件")
    raw = render().encode()
    if args.write:
        TARGET.write_bytes(raw)
    elif TARGET.read_bytes() != raw:
        raise ValueError("月度回放与存档不一致")
    print("已核对十个岗位及独立的十二项任务。未调用云端或支付费用。")
