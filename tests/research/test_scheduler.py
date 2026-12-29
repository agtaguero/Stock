"""Drive production SQLite state with a deterministic clock, including real reopens."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from uuid import uuid4

import pytest

from packages.contracts.research import Permissions, ResearchCommand, ResearchOptions
from services.foundation.backup import DATABASE, RECEIPT, backup, restore
from services.foundation.storage import Conflict, Store
from services.market.instruments import SHANGHAI
from services.research import billing
from services.research.scheduler import Scheduler


class Clock:
    def __init__(self):
        self.at = datetime(2026, 12, 29, 9, 29, 52, tzinfo=SHANGHAI)

    def __call__(self):
        return self.at

    def move(self, seconds=1):
        self.at += timedelta(seconds=seconds)


@pytest.fixture
def scheduler(tmp_path):
    with closing(Store(tmp_path / "stock", ["DEMO05"])) as store:
        yield Scheduler(store, "local", Clock())


def command(s, action="start", *, permission=None, **options):
    return ResearchCommand(
        operation=str(uuid4()),
        database=s.store.identity,
        location=s.location,
        revision=s.status().plan.revision,
        action=action,
        permission=permission,
        options=ResearchOptions(
            permissions=Permissions(
                research=options.pop("research", True),
                background=options.pop("background", True),
                pay=options.get("budgetFen", 0) > 0,
            ),
            **options,
        )
        if action in ("start", "save")
        else None,
    )


def run(s, action="start", **options):
    return s.command(command(s, action, **options), "main")


def ticks(s, n=1):
    for _ in range(n):
        s.clock.move()
        s.tick()
    return s.status()


def test_save_only_and_complete_with_restart(scheduler):
    s = scheduler
    saved = run(s, "save")
    assert saved.plan.phase == "draft" and not ticks(s, 30).plan.jobs
    assert not saved.history[0].text.startswith("已启动")
    start = command(s)
    first = s.command(start, "main")
    repeated = s.command(start, "second")
    assert repeated.receipt == first.receipt and repeated.plan == first.plan
    assert not repeated.requests and not repeated.expenseFen
    with pytest.raises(Conflict, match="操作号"):
        s.command(start.model_copy(update={"action": "pause", "options": None}), "main")
    before = ticks(s, 6).plan
    assert len(before.jobs) == 1 and before.delivered == 3 and before.jobs[0].report
    assert "18,500" not in before.model_dump_json()
    assert "22,150 万元" in before.jobs[0].report.conclusion
    home = s.store.root
    s.store.close()
    with closing(Store(home, ["DEMO05"])) as reopened:
        fresh = Scheduler(reopened, "local", s.clock)
        after = ticks(fresh, 12)
        assert after.plan.phase == "completed" and after.plan.delivered == 4
        original, review = after.plan.jobs
        assert original == before.jobs[0] and original.topic == review.topic
        assert original.report.revision == 1 and review.report.revision == 2
        assert review.report.replaces == original.eventId
        assert (original.report.valueFen, review.report.valueFen) == (22150000000, 18500000000)
        assert review.report.cutoff == "2026-12-29T11:12:08+08:00"
        assert "16.48%" in review.report.conclusion
        assert sum("未重复" in r.text for r in after.history) == 2
        assert sum("只读公告目录" in r.text for r in after.history) == 1
        assert "meeting/1" not in after.model_dump_json()
        assert len(after.charges) == 2 and all(c.actualFen == 0 for c in after.charges)
        assert not after.requests and not after.expenseFen
        assert fresh.command(start, "main").plan == after.plan
        assert run(fresh, "save").previous == [1]
        assert fresh.status(plan=1).plan == after.plan


def test_parallel_commands_and_stale_owner(scheduler):
    s = scheduler
    same = command(s)
    with ThreadPoolExecutor(max_workers=5) as pool:
        receipts = list(pool.map(lambda _: s.command(same, "window").receipt, range(10)))
    assert (
        len({r.revision for r in receipts}) == 1
        and sum(item.operation == same.operation for item in s.status().history) == 1
    )
    old = command(s, "pause")
    assert run(s, "pause").plan.phase == "paused"
    with pytest.raises(Conflict, match="变更"):
        s.command(old, "main")
    latest = Scheduler(s.store, "local", s.clock)
    with pytest.raises(Conflict, match="调度权"):
        s.tick()
    with pytest.raises(Conflict, match="调度权"):
        s.command(same, "main")
    assert latest.status().plan.phase == "paused"
    assert run(latest, "resume").plan.phase == "running"
    assert ticks(latest, 10).plan.phase == "completed"


@pytest.mark.parametrize("point", range(11))
def test_recover_each_durable_boundary(scheduler, point):
    s = scheduler
    run(s, budgetFen=500)
    ticks(s, point)
    other = Scheduler(s.store, "local", s.clock)
    status = other.status()
    if point in (3, 9):
        assert status.balance.unknownFen == 200
        assert ticks(other, 2).plan == status.plan
        run(other, "reconcile")
    if point in (2, 8):
        assert status.balance.reservedFen == 0
        assert any(c.stage == "released" for c in status.charges)
    end = ticks(other, 14)
    assert end.plan.phase == "completed" and len(end.plan.jobs) == 2
    assert end.balance.settledFen == 240 and end.balance.remainingFen == 260
    assert sum(c.stage == "settled" for c in end.charges) == 2
    assert not end.balance.unresolved


@pytest.mark.parametrize("scenario", ["limited", "startup"])
def test_timed_wait_and_safe_unsent_retry(scheduler, scenario):
    s = scheduler
    run(s, scenario=scenario, budgetFen=500)
    delayed = ticks(s, 2)
    assert delayed.plan.retryAt and delayed.plan.jobs[0].stage == "waiting"
    assert delayed.balance.remainingFen == 500 and delayed.charges[0].stage == "released"
    assert ticks(s, 4).plan == delayed.plan
    assert ticks(s).plan.jobs[0].attempts == 2
    assert ticks(s, 12).balance.settledFen == 240


@pytest.mark.parametrize("scenario", ["partial", "unknown"])
def test_pending_across_calendar_boundary(scheduler, scenario):
    s = scheduler
    s.clock.at = datetime(2026, 12, 31, 23, 59, 55, tzinfo=SHANGHAI)
    run(s, scenario=scenario, budgetFen=500)
    pending = ticks(s, 4)
    assert pending.balance.unknownFen == 200 and pending.plan.jobs[0].report is None
    s = Scheduler(s.store, "local", s.clock)
    newyear = ticks(s, 2)
    assert newyear.balance.month == "2027-01" and newyear.balance.remainingFen == 300
    assert len(newyear.charges) == 1 and newyear.plan.jobs[0].stage == "unknown"
    action = command(s, "reconcile")
    recovered = s.command(action, "main")
    assert recovered.plan.jobs[0].stage == "recovered"
    assert s.command(action, "main").plan == recovered.plan
    assert recovered.balance.unknownFen == 0
    final = ticks(s, 10)
    assert len(final.charges) == 2 and final.plan.phase == "completed"
    assert final.balance.settledFen == 120
    assert sum(c.actualFen for c in final.charges) == 240


@pytest.mark.parametrize("action", ["stop", "revoke"])
@pytest.mark.parametrize("point", [2, 3, 4])
def test_cancel_fences_receipts_after_restart(scheduler, action, point):
    s = scheduler
    run(s, scenario="unknown", budgetFen=500)
    ticks(s, point)
    state = run(s, action)
    assert state.plan.phase == {"stop": "stopped", "revoke": "revoked"}[action]
    assert state.plan.options.permissions.research == (action == "stop")
    assert state.balance.reservedFen == 0
    s = Scheduler(s.store, "local", s.clock)
    if point >= 3:
        assert run(s, "reconcile").balance.settledFen == 120
    final = ticks(s, 12)
    assert final.plan.phase == state.plan.phase
    assert len(final.plan.jobs) == 1 and final.plan.jobs[0].report is None
    assert final.balance.unresolved == 0 and final.requests == 0


def test_expiry_and_single_permission(scheduler):
    s = scheduler
    run(s, minutes=1, budgetFen=500)
    ticks(s, 2)
    run(s, "pause")
    s.clock.move(60)
    assert ticks(s).plan.phase == "expired"
    assert s.status().balance.reservedFen == 0
    with pytest.raises(Conflict):
        run(s, "resume")
    run(s, budgetFen=800)
    ticks(s, 3)
    state = run(s, "revoke", permission="pay")
    assert state.plan.phase == "revoked" and not state.plan.options.permissions.pay
    assert state.plan.options.budgetFen == 0 and state.plan.options.permissions.research
    assert run(s, "reconcile").balance.settledFen == 120
    assert not s.status().plan.jobs[0].report


def test_window_lease_and_explicit_background(scheduler):
    s = scheduler
    run(s, background=False, scenario="limited")
    assert s.activity() == "foreground"
    s.presence("wrong", False)
    ticks(s, 2)
    s.presence("main", False)
    assert ticks(s).plan.phase == "paused"
    run(s, "resume")
    s.clock.move(14)
    assert ticks(s).plan.phase == "paused"
    run(s, "resume")
    s = Scheduler(s.store, "local", s.clock)
    assert s.status().plan.phase == "paused"
    run(s, "stop")
    run(s, background=True)
    assert s.activity() == "background"
    s.presence("main", False)
    s.clock.move(600)
    assert "缺口" in ticks(s).plan.reason
    assert ticks(s, 12).plan.phase == "completed"
    assert s.activity() == "idle"


def test_cross_location_and_restore_drop_authority(scheduler, tmp_path):
    s = scheduler
    run(s, budgetFen=700)
    ticks(s, 3)
    path = tmp_path / "snap"
    backup(s.store.root, path)
    restore(path, tmp_path / "copy")
    with closing(Store(tmp_path / "copy", [])) as copied:
        new = Scheduler(copied, "local", s.clock)
        assert ticks(new, 5).plan.phase == "revoked"
        assert new.status().balance.unknownFen == 200
    remote = Scheduler(s.store, "server", s.clock)
    assert remote.status().plan.phase == "revoked"
    assert remote.status().plan.options.permissions == Permissions()
    assert not ticks(remote, 5).plan.jobs[0].report
    with pytest.raises(Conflict):
        run(remote, "resume")


def test_schema_v2_upgrade_is_backed_up(tmp_path):
    root = tmp_path / "old"
    with closing(Store(root, ["DEMO05"])) as initial:
        identity = initial.identity
    with closing(sqlite3.connect(root / DATABASE)) as db:
        for (name,) in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'research_%'"
        ).fetchall():
            db.execute(f"DROP TABLE {name}")
        db.execute("PRAGMA user_version=2")
        db.commit()
    with closing(Store(root, [])) as upgraded:
        assert upgraded.identity == identity and upgraded.preferences("demo").groups[0].symbols == [
            "DEMO05"
        ]
        assert Scheduler(upgraded, "server").status().plan.phase == "draft"
    copies = list((root / "backups").glob("*-before-upgrade-*"))
    assert len(copies) == 1 and json.loads((copies[0] / RECEIPT).read_text())["schema"] == 2


def test_rate_limit_deadline_survives_restart(scheduler):
    s = scheduler
    run(s, scenario="limited")
    deadline = ticks(s, 2).plan.retryAt
    resumed = Scheduler(s.store, "local", s.clock)
    assert ticks(resumed, 4).plan.retryAt == deadline
    assert ticks(resumed).plan.jobs[0].attempts == 2


def test_pending_result_keeps_the_visible_window_lease(scheduler):
    s = scheduler
    run(s, scenario="unknown", background=False)
    assert ticks(s, 4).balance.unresolved == 1
    for _ in range(5):
        assert s.activity() == "foreground"
        s.presence("main", True)
        assert ticks(s, 4).plan.phase == "running"
    run(s, "reconcile")
    assert ticks(s, 9).plan.phase == "completed"


def test_charge_belongs_to_dispatch_month_even_when_reserved_in_december(scheduler):
    s = scheduler
    s.clock.at = datetime(2026, 12, 31, 23, 59, 57, tzinfo=SHANGHAI)
    run(s, budgetFen=300)
    assert ticks(s, 2).charges[0].month == "2026-12"
    sent = ticks(s)
    assert sent.charges[0].month == "2027-01" and sent.balance.sentFen == 200
    result = ticks(s, 8)
    assert result.plan.phase == "paused"
    assert result.balance.settledFen == 120 and result.balance.remainingFen == 180
    assert len(result.charges) == 1


def test_overage_between_reservation_and_send_halts_paid_work(scheduler):
    s = scheduler
    run(s, budgetFen=500)
    reserved = ticks(s, 2)
    now = reserved.confirmed
    assert reserved.balance.reservedFen == 200
    with s.store.transaction() as db:
        billing.reserve(
            db,
            "prior",
            "earlier",
            0,
            now,
            cap=500,
            maximum=100,
            valid_until=reserved.plan.expires,
            paid=True,
        )
        billing.mark_sent(db, "prior", now)
        billing.settle(db, "prior", 160, now)
    blocked = ticks(s)
    assert blocked.plan.phase == "paused" and blocked.balance.frozen
    assert blocked.balance.excessFen == 60
    assert blocked.balance.reservedFen == blocked.balance.sentFen == 0
    assert blocked.charges[0].stage == "released"
    run(s, "stop")
    run(s)
    assert ticks(s, 12).plan.phase == "completed"


def test_only_old_ledger_is_touched_when_receipt_arrives_in_new_plan(scheduler):
    s = scheduler
    run(s, budgetFen=500, scenario="unknown")
    first = ticks(s, 4)
    assert first.balance.unresolved == 1
    stopped = run(s, "stop")
    next_plan = run(s)
    assert next_plan.plan.id == 2
    current = run(s, "reconcile")
    assert current.plan.reason == next_plan.plan.reason
    assert current.balance.settledFen == 120 and not current.charges
    assert s.status(plan=1).plan == stopped.plan
    assert not s.status(plan=1).plan.jobs[0].report
    assert ticks(s, 12).plan.phase == "completed"


def test_revoke_log_names_only_the_affected_setting(scheduler):
    s = scheduler
    run(s, budgetFen=500)
    event = run(s, "revoke", permission="pay")
    assert "已撤回模拟付费" in event.history[0].text
    assert event.plan.options.permissions.research
    assert "不外发、不交易" in event.history[-1].text


def test_bad_units_still_settle_the_bill_without_sealing_a_result(scheduler):
    s = scheduler
    run(s, scenario="mismatch", budgetFen=500)
    end = ticks(s, 8)
    assert end.plan.phase == "stopped" and end.plan.delivered == 1
    assert end.plan.jobs[0].stage == "rejected"
    assert end.plan.jobs[0].report is None
    assert end.balance.settledFen == 120 and end.balance.unresolved == 0
    assert "未通过证据核验" in end.plan.reason
    s = Scheduler(s.store, "local", s.clock)
    assert ticks(s, 10).plan == end.plan
    with pytest.raises(Conflict):
        run(s, "resume")


def test_lock_wait_must_not_extend_the_grant_or_the_foreground_lease(scheduler, monkeypatch):
    from contextlib import contextmanager

    s = scheduler
    original = s.store.transaction

    @contextmanager
    def delayed():
        with original() as db:
            s.clock.move(2)
            yield db

    for background, advance, expected in [(False, 9, "paused"), (True, 57, "expired")]:
        run(s, budgetFen=500, minutes=1, background=background)
        assert ticks(s, 2).plan.jobs[0].stage == "reserved"
        s.clock.move(advance)
        with monkeypatch.context() as patch:
            patch.setattr(s.store, "transaction", delayed)
            s.tick()
        result = s.status()
        assert result.plan.phase == expected
        assert result.balance.remainingFen == 500
        assert result.charges[0].stage == "released"
        if expected == "paused":
            run(s, "stop")


def test_history_has_only_its_own_fees_and_audits_late_settlement(scheduler):
    s = scheduler
    for amount in [500, 1000]:
        run(s, scenario="unknown", budgetFen=amount)
        ticks(s, 4)
        run(s, "stop")
    live = run(s, budgetFen=1500)
    assert live.plan.id == 3 and live.balance.unresolved == 2
    assert {c.plan for c in live.charges} == {1, 2}
    before = s.status(plan=1)
    assert [c.plan for c in before.charges] == [1]
    assert before.balance == live.balance
    op = command(s, "reconcile")
    for _ in range(2):
        after = s.command(op, "main")
        assert after.balance.settledFen == 240
        assert after.balance.remainingFen == 1260
        assert not after.charges
        for i in [1, 2]:
            archived = s.status(plan=i)
            assert archived.plan.phase == "stopped"
            assert archived.plan.jobs[0].report is None
            assert [c.actualFen for c in archived.charges] == [120]
            records = [entry for entry in archived.history if entry.operation == op.operation]
            assert len(records) == 1
            assert f"计划 #3 核对了任务 A-{i}-1" in records[0].text
            assert "120 模拟分" in records[0].text
    assert s.status(plan=1).plan == before.plan
