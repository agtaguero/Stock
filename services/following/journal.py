"""One SQLite transaction per pilot intent. No network sender, timers or credentials."""

import sqlite3
from uuid import uuid4

from sqlalchemy.engine import Connection

from packages.contracts.pilot import (
    PilotArchive,
    PilotCommand,
    PilotEntry,
    PilotFollow,
    PilotStatus,
)
from packages.contracts.pilot_research import CloudProvider, CloudScenario, PilotResearch
from services.following.inbox import Inbox
from services.following.mailboxes import current_mailboxes
from services.foundation.storage import Conflict, Store

_LAST = """SELECT revision, inbox, study, message, receipt FROM pilot_journal ORDER BY revision DESC LIMIT 1"""
_ADD = """INSERT INTO pilot_journal (revision, operation, command, inbox, study, message, receipt)
          VALUES (?,?,?,?,?,?,?)"""


def on_restore(db: sqlite3.Connection) -> None:
    """Retain the audit trail, append an independent stop and invalidate pending revisions."""
    # The original library id is intentionally preserved for data history, not as
    # authority to replay a pending subscription against a different copy.
    if (
        db.execute("UPDATE pilot_authority SET scope=? WHERE singleton=1", (uuid4().hex,)).rowcount
        != 1
    ):
        raise ValueError("缺少投研副本标识")
    row = db.execute(_LAST).fetchone()
    inbox = Inbox.model_validate_json(row[1]) if row else Inbox()
    inbox.stop_all(restored=True)
    if not row:
        db.execute("INSERT INTO pilot_studies VALUES (1,?)", (_study().model_dump_json(),))
    db.execute(
        _ADD,
        (
            row[0] + 1 if row else 1,
            None,
            "restore",
            inbox.model_dump_json(),
            row[2] if row else 1,
            "已从备份恢复，所有测试渠道已停用。",
            inbox.view().model_dump_json(),
        ),
    )


def _study(provider: CloudProvider = "openai", scenario: CloudScenario = "no_key") -> PilotResearch:
    # Opening the library only needs its authority scope. Do not initialize
    # the holdout, team and cloud fixtures until the first actual rehearsal.
    from services.research.pilot import run_pilot

    result = PilotResearch.model_validate(run_pilot(provider, scenario))
    if (
        result.cloud.provider != provider
        or result.cloud.scenario != scenario
        or not result.study.verified
    ):
        raise Conflict("回执与核对目标不一致，未保存结果")
    return result


def _summary(command: PilotCommand, text: str) -> str:
    if command.provider and command.scenario:
        provider = {"openai": "OpenAI", "qwen": "通义千问", "deepseek": "DeepSeek"}[
            command.provider
        ]
        scenario = {
            "normal": "正常",
            "no_key": "无凭证",
            "quota": "额度不足",
            "tool_denied": "工具拒绝",
            "revoked": "撤权",
            "stopped": "停止",
            "duplicate": "重复回执",
            "timeout": "超时待核",
        }[command.scenario]
        return f"{provider} · {scenario} · {text}"
    if command.channel:
        team = command.team or "B"
        label = "主模拟组合" if team == "main" else f"{team} 队"
        channel = "手机" if command.channel == "phone" else "邮件"
        return f"{label} · {channel} · {text}"
    return text


class Pilot:
    def __init__(self, store: Store) -> None:
        self.store = store
        with store.engine.connect() as db:
            self.scope: str = db.exec_driver_sql(
                "SELECT scope FROM pilot_authority WHERE singleton=1"
            ).scalar_one()

    def archive(self, before: int | None = None) -> PilotArchive:
        with self.store.engine.connect() as db:
            rows = db.exec_driver_sql(
                """SELECT revision, recorded_utc, command, message, json_extract(inbox, '$.run') AS round
                   FROM pilot_journal WHERE revision < ? ORDER BY revision DESC LIMIT 21""",
                (before if before is not None else 2**53,),
            ).all()
        entries = [
            PilotEntry(
                revision=row.revision,
                recordedUtc=row.recorded_utc.replace(" ", "T") + "Z",
                action=(
                    "restore"
                    if row.command == "restore"
                    else PilotCommand.model_validate_json(row.command).action
                ),
                run=row.round,
                message=row.message,
            )
            for row in rows[:20]
        ]
        return PilotArchive(
            database=self.store.identity,
            scope=self.scope,
            entries=entries,
            before=entries[-1].revision if len(rows) > 20 else None,
        )

    def read(self, revision: int | None = None) -> PilotStatus:
        with self.store.engine.connect() as db:
            return self._status(db, revision=revision)

    def _status(
        self, db: Connection, replayed: bool = False, revision: int | None = None
    ) -> PilotStatus:
        if revision is not None:
            row = db.exec_driver_sql(
                "SELECT revision, inbox, study, message, receipt FROM pilot_journal WHERE revision=?",
                (revision,),
            ).one_or_none()
            if row is None:
                raise Conflict("该修订不存在，请刷新历史记录")
        else:
            row = db.exec_driver_sql(_LAST).one_or_none()
        if row is None:
            initial = Inbox()
            follow = initial.view()
            return PilotStatus(
                database=self.store.identity,
                scope=self.scope,
                revision=0,
                message="离线合成样本，未调用模型或发送消息。",
                research=_study(),
                follow=follow,
                mailboxes=current_mailboxes(initial, follow),
            )
        # A historic receipt must not change if a future version revises
        # the sample tape, price ladder, cloud defaults or study program.
        research = PilotResearch.model_validate_json(
            db.exec_driver_sql(
                "SELECT result FROM pilot_studies WHERE revision=?", (row.study,)
            ).scalar_one()
        )
        follow = PilotFollow.model_validate_json(row.receipt)
        if revision is not None:
            follow.actions.clear()
            for sub in follow.subscriptions:
                sub.actions.clear()
            for event in follow.timeline:
                for delivery in event.deliveries:
                    delivery.actions.clear()
        return PilotStatus(
            database=self.store.identity,
            scope=self.scope,
            revision=row.revision,
            message="该操作已记录，显示当前状态。" if replayed else row.message,
            research=research,
            follow=follow,
            # This derived view does not enter the v5 journal. Never project
            # a historic permission set into today's test inbox.
            mailboxes=(
                []
                if revision is not None
                else current_mailboxes(Inbox.model_validate_json(row.inbox), follow)
            ),
        )

    def apply(self, command: PilotCommand) -> PilotStatus:
        if command.database != self.store.identity or command.scope != self.scope:
            raise Conflict("资料库已变更，请重新打开演练")
        payload = command.model_dump_json(exclude_none=True)
        with self.store.transaction() as db:
            old = db.exec_driver_sql(
                "SELECT command FROM pilot_journal WHERE operation=?", (command.operation,)
            ).scalar_one_or_none()
            if old is not None:
                if old != payload:
                    raise Conflict("同一操作号不能改变请求内容")
                return self._status(db, replayed=True)
            head = db.exec_driver_sql(_LAST).one_or_none()
            if command.revision != (head.revision if head else 0):
                raise Conflict("演练已有新回执，请刷新后再操作")
            revision = command.revision + 1
            inbox = Inbox.model_validate_json(head.inbox) if head else Inbox()
            study_id = head.study if head else None
            if command.action == "run":
                if command.provider is None or command.scenario is None:
                    raise Conflict("请核对模拟通道和场景")
                result = _study(command.provider, command.scenario)
                message = "已保存合成回执。没有调用真实模型，未生成委托。"
            else:
                message = inbox.advance(command)
                # The first notification can precede any cloud exercise. Freeze
                # the paused, zero-request sample shown then, once per journal.
                result = _study() if study_id is None else None
            if result is not None:
                db.exec_driver_sql(
                    "INSERT INTO pilot_studies VALUES (?,?)", (revision, result.model_dump_json())
                )
                study_id = revision
            db.exec_driver_sql(
                _ADD,
                (
                    revision,
                    command.operation,
                    payload,
                    inbox.model_dump_json(),
                    study_id,
                    _summary(command, message),
                    inbox.view().model_dump_json(),
                ),
            )
            return self._status(db)
