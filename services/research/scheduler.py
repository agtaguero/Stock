"""Single-seat, restartable offline scheduler. Each progression is one SQLite commit."""

from collections.abc import Callable
from datetime import datetime, timedelta
from threading import RLock
from typing import Literal
from uuid import uuid4

from sqlalchemy.engine import Connection

from packages.contracts.research import (
    Location,
    Permissions,
    ResearchCommand,
    ResearchLog,
    ResearchOptions,
    ResearchPlan,
    ResearchReceipt,
    ResearchStatus,
)
from services.foundation.storage import Conflict, Store
from services.market.instruments import SHANGHAI
from services.research import billing, policy
from services.research.evidence import read_feed
from services.research.workflow import advance, interrupt, log, reconcile, stamp

LEASE = timedelta(seconds=12)
GAP = timedelta(seconds=15)
PERMISSION_NAMES = {
    "research": "研究",
    "send": "资料外发",
    "pay": "模拟付费",
    "search": "网页搜索",
    "writeTools": "写工具",
    "trade": "模拟操盘",
    "background": "关窗后继续",
}


class OwnershipLost(Conflict):
    """A newer scheduler took over. The old loop cannot even suspend its successor."""


def current_time() -> datetime:
    return datetime.now(SHANGHAI)


def current(db: Connection, plan: int | None = None) -> ResearchPlan:
    raw = db.exec_driver_sql(
        "SELECT body FROM research_plans ORDER BY id DESC LIMIT 1"
        if plan is None
        else "SELECT body FROM research_plans WHERE id=?",
        () if plan is None else (plan,),
    ).scalar_one_or_none()
    if raw is None:
        raise Conflict("未找到研究计划")
    return ResearchPlan.model_validate_json(raw)


def persist(db: Connection, p: ResearchPlan, now: str) -> None:
    p.updated = now
    p.serial += 1
    db.exec_driver_sql(
        """INSERT INTO research_plans VALUES (?,?)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body""",
        (p.id, p.model_dump_json()),
    )


def draft(location: Location, now: str) -> ResearchPlan:
    return ResearchPlan(
        id=1,
        revision=0,
        serial=0,
        location=location,
        phase="draft",
        options=ResearchOptions(permissions=Permissions()),
        started=None,
        expires=None,
        updated=now,
        delivered=0,
        jobs=[],
        reason="尚未启动。默认只看盘。",
        retryAt=None,
    )


def expire(db: Connection, p: ResearchPlan, now: str) -> None:
    interrupt(db, p, now, cancel=True)
    p.phase = "expired"
    p.revision += 1
    p.reason = "授权已到期。已取消排队任务，已发出的回执只可核账。"
    log(db, p, now, p.reason)


def suspend(db: Connection, p: ResearchPlan, now: str, reason: str) -> None:
    interrupt(db, p, now)
    p.phase = "paused"
    p.revision += 1
    p.reason = reason
    log(db, p, now, reason)


class Scheduler:
    def __init__(
        self, store: Store, location: Location, clock: Callable[[], datetime] = current_time
    ):
        self.store = store
        self.location: Location = location
        self.clock = clock
        self.owner = uuid4().hex
        self._lock = RLock()
        self.controller: str | None = None
        self.seen = self.heartbeat = clock()
        self.feed = read_feed()
        now = stamp(self.seen)
        # The directory lock excludes another process. This fence also rejects old
        # callbacks after authority handoff, even in a single Python process.
        with store.transaction() as db:
            restored = (
                db.exec_driver_sql(
                    "SELECT owner FROM research_authority WHERE seat=1"
                ).scalar_one_or_none()
                == "restored"
            )
            db.exec_driver_sql(
                "INSERT OR REPLACE INTO research_authority VALUES (1,?)", (self.owner,)
            )
            if db.exec_driver_sql("SELECT 1 FROM research_plans LIMIT 1").first() is None:
                p = draft(location, now)
                persist(db, p, now)
            else:
                p = current(db)
                if restored or p.location != self.location:
                    interrupt(db, p, now, cancel=True)
                    p.phase = "revoked"
                    p.location = location
                    p.options.permissions = Permissions()
                    p.options.budgetFen = 0
                    p.revision += 1
                    p.reason = "已从备份恢复或运行位置改变。原授权不能迁移，请重新确认。"
                    log(db, p, now, p.reason)
                    persist(db, p, now)
                elif p.phase in ("running", "paused"):
                    self._recover(db, p, now)
                    persist(db, p, now)
        self._phase = p.phase

    def _recover(self, db: Connection, p: ResearchPlan, now: str) -> None:
        log(
            db, p, now, f"后台重启，检查从 {p.updated} 到当前的运行缺口。只补可核实公告，不补交易。"
        )
        interrupt(db, p, now)
        if not p.expires or p.expires <= now or now < p.updated:
            expire(db, p, now)
        elif p.phase == "running":
            if not p.options.permissions.background:
                suspend(db, p, now, "后台已重启。未授权关窗继续，请确认后恢复。")
            elif any(j.stage == "unknown" for j in p.jobs):
                p.reason = "中断前的模拟回执待核，不会重复发出。"
            else:
                p.reason = "已恢复断点，将重新核对授权和输入。"

    def _check(self, db: Connection) -> None:
        leader = db.exec_driver_sql(
            "SELECT owner FROM research_authority WHERE seat=1"
        ).scalar_one()
        if self.owner != leader:
            raise OwnershipLost("调度权已经转移，请重新连接后台")

    def _apply(
        self, db: Connection, p: ResearchPlan, cmd: ResearchCommand, at: datetime
    ) -> ResearchPlan:
        now = stamp(at)
        action = cmd.action
        if cmd.revision != p.revision:
            raise Conflict("控制状态已经变更，请先查询最新结果")
        if action in ("save", "start"):
            if p.phase in ("running", "paused"):
                raise Conflict("请先停止已有计划")
            if not cmd.options:
                raise Conflict("缺少授权范围")
            if p.phase != "draft":
                old = p
                p = draft(self.location, now)
                p.id = old.id + 1
                p.revision, p.serial = old.revision, old.serial
            p.options = cmd.options.model_copy(deep=True)
            p.location = self.location
            p.reason = "已保存，尚未排队。请明确启动。"
            if action == "start":
                if reason := policy.blocked(p.options, self.location, int(at.timestamp())):
                    raise Conflict(reason)
                p.phase = "running"
                p.started = now
                p.expires = stamp(at + timedelta(minutes=p.options.minutes))
                p.reason = "已启动 A 队离线研究，等待第一份公告。"
                place = "本机" if self.location == "local" else "独立 Linux"
                setting = "关窗继续" if p.options.permissions.background else "关窗暂停"
                log(
                    db,
                    p,
                    now,
                    f"{place} · {setting} · 仅离线固定回执 v1 · 不外发、不交易。模拟月上限 {p.options.budgetFen} 分。到期 {p.expires}",
                )
        elif action == "pause":
            if p.phase != "running":
                raise Conflict("当前没有正在运行的团队")
            p.phase = "paused"
            p.reason = "A 队暂停，保留进度和已有占用。"
        elif action == "resume":
            if (
                p.phase != "paused"
                or not p.expires
                or p.expires <= now
                or p.location != self.location
                or policy.blocked(p.options, self.location, int(at.timestamp()))
            ):
                raise Conflict("当前计划无法继续，请复核位置、权限和有效期")
            p.phase = "running"
            p.reason = "已恢复 A 队，从原断点继续。"
        elif action == "stop":
            if p.phase not in ("running", "paused"):
                raise Conflict("当前没有可停止的计划")
            interrupt(db, p, now, cancel=True)
            p.phase = "stopped"
            p.reason = "计划已停止。已取消排队任务，保留报告和授权设置，迟到回执只核账。"
        elif action == "revoke":
            if cmd.permission:
                if not getattr(p.options.permissions, cmd.permission):
                    raise Conflict("这一项权限已关闭")
                setattr(p.options.permissions, cmd.permission, False)
            else:
                p.options.permissions = Permissions()
            if not p.options.permissions.pay:
                p.options.budgetFen = 0
            interrupt(db, p, now, cancel=True)
            p.phase = "revoked"
            scope = PERMISSION_NAMES[cmd.permission] if cmd.permission else "全部授权"
            p.reason = f"已撤回{scope}，原计划结束。保留已封存报告，重新运行须明确启动。"
        elif action == "reconcile":
            recovered, message = reconcile(db, p, now, cmd.operation)
            if p.phase == "running" and recovered:
                p.reason = message
            log(db, p, now, message, cmd.operation)
        p.revision += 1
        if action != "reconcile":
            log(db, p, now, p.reason, cmd.operation)
        return p

    def command(self, cmd: ResearchCommand, controller: str) -> ResearchStatus:
        received = stamp(self.clock())
        if cmd.database != self.store.identity or cmd.location != self.location:
            raise Conflict("操作与当前资料库或运行位置不匹配")
        with self._lock:
            with self.store.transaction() as db:
                self._check(db)
                at = self.clock()
                now = stamp(at)
                p = current(db)
                old = db.exec_driver_sql(
                    "SELECT payload FROM research_operations WHERE operation=?", (cmd.operation,)
                ).scalar_one_or_none()
                if old is not None:
                    if old != cmd.model_dump_json():
                        raise Conflict("操作号已用于另一条指令")
                else:
                    p = self._apply(db, p, cmd, at)
                    receipt = ResearchReceipt(
                        operation=cmd.operation,
                        action=cmd.action,
                        revision=p.revision,
                        received=received,
                        confirmed=now,
                        permission=cmd.permission,
                        phase=p.phase,
                        plan=p.id,
                    )
                    db.exec_driver_sql(
                        "INSERT INTO research_operations VALUES (?,?,?)",
                        (cmd.operation, cmd.model_dump_json(), receipt.model_dump_json()),
                    )
                    persist(db, p, now)
            if old is None and cmd.action in ("start", "resume"):
                self.controller = controller
                self.seen = at
                if cmd.action == "start":
                    self.heartbeat = at
            self._phase = p.phase
            return self.status(cmd.operation)

    def presence(self, controller: str, visible: bool) -> None:
        with self._lock:
            if self.controller != controller or self._phase != "running":
                return
            now = self.clock()
            if visible and timedelta(0) <= now - self.seen < LEASE:
                self.seen = now
                return
            with self.store.transaction() as db:
                self._check(db)
                p = current(db)
                if p.phase == "running" and not p.options.permissions.background:
                    suspend(db, p, stamp(now), "主窗口已关闭或连接超时，未授权关窗继续。")
                    persist(db, p, stamp(now))
            self._phase = p.phase

    def tick(self) -> None:
        with self._lock:
            if self._phase not in ("running", "paused"):
                self.heartbeat = self.clock()
                return
            with self.store.transaction() as db:
                self._check(db)
                p = current(db)
                # BEGIN IMMEDIATE may have waited for a writer. Re-read the clock
                # under the write lock before checking grants or marking a send.
                at = self.clock()
                previous, self.heartbeat = self.heartbeat, at
                now = stamp(at)
                if p.phase not in ("running", "paused"):
                    return
                if not p.expires or p.expires <= now or at < previous:
                    expire(db, p, now)
                elif p.phase == "paused":
                    return
                elif not p.options.permissions.background and at - self.seen >= LEASE:
                    suspend(db, p, now, "窗口心跳中断，研究保留在当前断点。")
                elif at - previous > GAP:
                    interrupt(db, p, now)
                    p.reason = (
                        f"检测到运行缺口（{stamp(previous)} 至 {now}）。仅补可核实资料，不补交易。"
                    )
                    log(db, p, now, p.reason)
                else:
                    message = advance(db, p, self.feed, at)
                    if message is None:
                        return
                    p.reason = message
                    log(db, p, now, message)
                persist(db, p, now)
            self._phase = p.phase

    def status(self, operation: str | None = None, plan: int | None = None) -> ResearchStatus:
        with self.store.engine.connect() as db:
            db.exec_driver_sql("BEGIN")
            self._check(db)
            live = current(db)
            archived = plan is not None and plan != live.id
            p = current(db, plan) if archived else live
            now = stamp(self.clock())
            raw = (
                db.exec_driver_sql(
                    "SELECT receipt FROM research_operations WHERE operation=?", (operation,)
                ).scalar_one_or_none()
                if operation
                else None
            )
            history = [
                ResearchLog.model_validate(row)
                for row in db.exec_driver_sql(
                    "SELECT plan,time,text,operation FROM research_log WHERE plan=? ORDER BY seq DESC LIMIT 100",
                    (p.id,),
                ).mappings()
            ]
            previous = list(
                db.exec_driver_sql(
                    "SELECT id FROM research_plans WHERE id<? ORDER BY id DESC LIMIT 20", (p.id,)
                ).scalars()
            )
            return ResearchStatus(
                database=self.store.identity,
                location=self.location,
                confirmed=now,
                heartbeat=stamp(self.heartbeat),
                plan=p,
                balance=billing.balance(db, now[:7], live.options.budgetFen),
                charges=billing.charges(db, p.id, include_pending=not archived),
                history=history,
                receipt=ResearchReceipt.model_validate_json(raw) if raw else None,
                requests=0,
                expenseFen=0,
                previous=previous,
            )

    def fail_closed(self) -> None:
        with self._lock:
            with self.store.transaction() as db:
                self._check(db)
                p = current(db)
                if p.phase != "running":
                    return
                now = stamp(self.clock())
                suspend(db, p, now, "研究步骤未能核验，已暂停。请检查本地依据与账单。")
                persist(db, p, now)
            self._phase = p.phase

    def activity(self) -> Literal["foreground", "background", "idle"]:
        if self._phase != "running":
            return "idle"
        with self.store.engine.connect() as db:
            p = current(db)
            if p.phase != "running" or (
                p.options.permissions.background and any(j.stage == "unknown" for j in p.jobs)
            ):
                return "idle"
            return "background" if p.options.permissions.background else "foreground"
