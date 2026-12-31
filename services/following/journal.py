"""One SQLite transaction per pilot intent. No network sender, timers or credentials."""

import sqlite3

from sqlalchemy.engine import Connection

from packages.contracts.pilot import PilotCommand, PilotStatus
from packages.contracts.pilot_research import CloudProvider, CloudScenario, PilotResearch
from services.following.inbox import Inbox
from services.foundation.storage import Conflict, Store
from services.research.pilot import run_pilot

DDL = (
    """CREATE TABLE pilot_studies (
        revision INTEGER PRIMARY KEY, result TEXT NOT NULL
    )""",
    """CREATE TABLE pilot_journal (
        revision INTEGER PRIMARY KEY, operation TEXT UNIQUE, command TEXT NOT NULL,
        inbox TEXT NOT NULL, study INTEGER REFERENCES pilot_studies(revision),
        message TEXT NOT NULL, recorded_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
)
_LAST = (
    """SELECT revision, inbox, study, message FROM pilot_journal ORDER BY revision DESC LIMIT 1"""
)
_ADD = """INSERT INTO pilot_journal (revision, operation, command, inbox, study, message)
          VALUES (?,?,?,?,?,?)"""


def on_restore(db: sqlite3.Connection) -> None:
    """Retain the audit trail, append an independent stop and invalidate pending revisions."""
    row = db.execute(_LAST).fetchone()
    inbox = Inbox.model_validate_json(row[1]) if row else Inbox()
    inbox.stop_all(restored=True)
    db.execute(
        _ADD,
        (
            row[0] + 1 if row else 1,
            None,
            "restore",
            inbox.model_dump_json(),
            row[2] if row else None,
            "已从备份恢复，所有测试渠道已停用。",
        ),
    )


def _study(provider: CloudProvider = "openai", scenario: CloudScenario = "normal") -> PilotResearch:
    result = PilotResearch.model_validate(run_pilot(provider, scenario))
    if (
        result.cloud.provider != provider
        or result.cloud.scenario != scenario
        or not result.study.verified
    ):
        raise Conflict("回执与核对目标不一致，未保存结果")
    return result


class Pilot:
    def __init__(self, store: Store) -> None:
        self.store = store

    def read(self) -> PilotStatus:
        with self.store.engine.connect() as db:
            return self._status(db)

    def _status(self, db: Connection, replayed: bool = False) -> PilotStatus:
        row = db.exec_driver_sql(_LAST).one_or_none()
        if row is None:
            return PilotStatus(
                database=self.store.identity,
                revision=0,
                message="离线合成样本，未调用模型或发送消息。",
                research=_study(),
                follow=Inbox().view(),
            )
        research = (
            _study()
            if row.study is None
            else PilotResearch.model_validate_json(
                db.exec_driver_sql(
                    "SELECT result FROM pilot_studies WHERE revision=?", (row.study,)
                ).scalar_one()
            )
        )
        return PilotStatus(
            database=self.store.identity,
            revision=row.revision,
            message="该操作已记录，显示当前状态。" if replayed else row.message,
            research=research,
            follow=Inbox.model_validate_json(row.inbox).view(),
        )

    def apply(self, command: PilotCommand) -> PilotStatus:
        if command.database != self.store.identity:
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
                db.exec_driver_sql(
                    "INSERT INTO pilot_studies VALUES (?,?)", (revision, result.model_dump_json())
                )
                study_id = revision
                message = "已保存合成回执。没有调用真实模型，未生成委托。"
            else:
                message = inbox.advance(command)
            db.exec_driver_sql(
                _ADD,
                (revision, command.operation, payload, inbox.model_dump_json(), study_id, message),
            )
            return self._status(db)
