"""Read isolated offline snapshots with the production scheduler, then rename their keys."""

import argparse
import json
from contextlib import closing
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from packages.contracts.research import ResearchCharge
from services.foundation.storage import Store
from services.market.instruments import SHANGHAI
from services.research import billing
from services.research.p2_attempts import Assignment, local_statement, project
from services.research.scheduler import Scheduler
from tests.research.test_scheduler import Clock, run, ticks

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p2"
HEADER = "task,channel,outcome,attempts,ordinal,request,month,state,reservedFen,actualFen"
DEC = "2026-12-31T23:59:57.000+08:00"
JAN = "2027-01-01T00:00:02.000+08:00"
SUB, DS, QW = "openai-subscription", "deepseek-metered", "qwen-metered"
PLAN = 1
# Synthetic integer fen. None denotes an unsent release, never a zero-priced receipt.
ROSTER = (
    ("T001", SUB, "done", ((DEC, 0, None), (DEC, 0, 0), (JAN, 0, 0))),
    ("T002", QW, "done", ((DEC, 160, None), (DEC, 120, 75), (JAN, 130, 82))),
    ("T003", DS, "rejected", ((DEC, 70, 45), (DEC, 100, 75))),
    ("T004", QW, "cancelled", ((DEC, 115, 90),)),
    ("T005", DS, "waiting", ()),
    ("T006", SUB, "cancelled", ((DEC, 0, 0),)),
    ("T007", DS, "cancelled", ()),
    ("T008", QW, "waiting", ((JAN, 100, None),)),
)
LATE = {"R008": 75, "R010": 0}


def roster() -> list[Assignment]:
    assignments: list[Assignment] = []
    index = 1
    for job, route, stage, attempts in ROSTER:
        order = tuple(f"R{i:03}" for i in range(index, index + len(attempts)))
        assignments.append(
            Assignment(job, route, stage, len(order), order[-1] if order else None, order)
        )
        index += len(order)
    return assignments


def csv(charges: list[ResearchCharge]) -> str:
    by_request = {c.request: c for c in charges}
    result = [HEADER]
    for t in roster():
        base = f"{t.job},{t.route},{t.stage},{t.attempts}"
        if not t.attempts:
            result.append(base + ",0,,,,,")
        for i, key in enumerate(t.order or (), 1):
            c = by_request[key]
            actual = c.actualFen if c.actualFen is not None else ""
            result.append(f"{base},{i},{key},{c.month},{c.stage},{c.reservedFen},{actual}")
    return "\n".join(result) + "\n"


def cloud(root: Path) -> tuple[dict, dict[str, str]]:
    def snapshot(ledger: list[ResearchCharge]) -> dict:
        normal = project(PLAN, roster(), ledger, include_older=False)
        replayed = project(PLAN, roster(), ledger[::-1] + ledger, include_older=False)
        assert normal == replayed
        return normal

    with closing(Store(root, [])) as store, store.transaction() as db:
        for at in (DEC, JAN):
            for item, (_, _, _, rounds) in zip(roster(), ROSTER, strict=True):
                for key, (date, limit, cost) in zip(item.order or (), rounds, strict=True):
                    if date != at:
                        continue
                    billing.reserve(
                        db,
                        key,
                        item.job,
                        PLAN,
                        at,
                        cap=500,
                        maximum=limit,
                        paid=limit > 0,
                        valid_until="2027-02-01T00:00:00.000+08:00",
                    )
                    if cost is not None:
                        billing.mark_sent(db, key, at)
                        if key not in LATE:
                            billing.settle(db, key, cost, at)
                    billing.interrupt(db, PLAN, at)
        before = billing.charges(db, PLAN)
        original = snapshot(before)
        assert original["heldFen"] == billing.balance(db, JAN[:7], 500).unknownFen
    with closing(Store(root, [])) as store, store.transaction() as db:
        assert snapshot(billing.charges(db, PLAN)) == original
        for key, actual in LATE.items():
            changed = billing.settle(db, key, actual, JAN)
            assert changed
        after = billing.charges(db, PLAN)
        writes = db.exec_driver_sql("SELECT total_changes()").scalar_one()
        for c in after:
            if c.actualFen is not None:
                changed = billing.settle(db, c.request, c.actualFen, JAN)
                assert not changed
        final = snapshot(after)
        for month in final["months"]:
            assert month["settledFen"] == billing.balance(db, month["month"], 500).settledFen
        assert writes == db.exec_driver_sql("SELECT total_changes()").scalar_one()
    return (
        dict(before=original, after=final),
        {"attempts-before.csv": csv(before), "attempts-after.csv": csv(after)},
    )


def local(root: Path) -> dict:
    results = {}

    def check(s: Scheduler, case: str, archive: int | None = None) -> None:
        data = s.status(plan=archive)
        assert data.requests == data.expenseFen == 0
        proof = local_statement(data, archived=archive is not None)
        assert proof == local_statement(s.status(plan=archive), archived=archive is not None)
        assert data == s.status(plan=archive)
        keys = {c.request: f"R{i:03}" for i, c in enumerate(reversed(data.charges), 1)}
        entries = [{**c.model_dump(), "request": keys[c.request]} for c in data.charges]
        jobs = [
            dict(
                id=j.id,
                stage=j.stage,
                attempts=j.attempts,
                request=keys[j.request] if j.request else None,
                sealed=j.report is not None,
            )
            for j in data.plan.jobs
        ]
        results[case] = dict(
            plan=data.plan.id,
            archived=archive is not None,
            jobs=jobs,
            charges=entries,
            expected=proof,
        )

    for case in (
        "limited",
        "startup",
        "mismatch",
        "blocked",
        "restart",
        "partial",
        "unknown",
        "free",
    ):
        clock = Clock()
        clock.at = datetime(2026, 12, 31, 23, 59, 55, tzinfo=SHANGHAI)
        home = root / case
        with closing(Store(home, ["DEMO05"])) as store:
            s = Scheduler(store, "local", clock)
            budget = {"free": 0, "blocked": 100}.get(case, 500)
            scenario = "normal" if case in ("blocked", "restart", "free") else case
            run(s, scenario=scenario, budgetFen=budget)
            ticks(s)
            if case == "free":
                check(s, "queued")
            ticks(s)
            check(s, case + "-start")
            if case in ("blocked", "restart"):
                continue
            ticks(s)
            if case == "free":
                check(s, "sent")
            ticks(s)
            if case in ("unknown", "partial"):
                check(s, case + "-pending")
                ticks(s, 2)
                if case == "unknown":
                    run(s, "stop")
                    run(s, budgetFen=500)
                    ticks(s, 2)
                    check(s, "two-plans")
                    check(s, "cancelled", 1)
                    run(s, "reconcile")
                    check(s, "after-late", 1)
                else:
                    run(s, "reconcile")
                    check(s, "recovered")
            ticks(s, 14)
            check(s, case)
    with closing(Store(root / "restart", ["DEMO05"])) as reopened:
        clock = Clock()
        clock.at = datetime(2026, 12, 31, 23, 59, 58, tzinfo=SHANGHAI)
        s = Scheduler(reopened, "local", clock)
        check(s, "after-reopen")
        ticks(s, 15)
        check(s, "restart")
    return results


def generate() -> dict[str, str]:
    with TemporaryDirectory() as folder:
        root = Path(folder)
        report, files = cloud(root / "cloud")
        result = dict(local=local(root), cloud=report)
        files["attempts.json"] = (
            json.dumps(result, indent=2, sort_keys=True, allow_nan=False) + "\n"
        )
        return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    for filename, contents in generate().items():
        path = ROOT / filename
        if path.is_symlink():
            raise ValueError("不能使用链接文件")
        if args.write:
            path.write_bytes(contents.encode())
        elif path.read_bytes() != contents.encode():
            raise ValueError("对照记录与存档不符")
    print("已复核本机调度器与三条虚构云端通道。未登录、发送或计费。")
