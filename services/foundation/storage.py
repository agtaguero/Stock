"""One local WAL per server. Reads never inspect unpublished files."""

import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import create_engine, event
from sqlalchemy.engine import URL, Connection

from packages.contracts.schema import (
    AlertActivity,
    CheckKind,
    LastTrigger,
    Library,
    Preferences,
    Run,
    TestNotice,
)

SCHEMA_VERSION = 5
DDL = (
    "CREATE TABLE identity (id TEXT PRIMARY KEY)",
    """CREATE TABLE preferences (
        library TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL
    )""",
    """CREATE TABLE operations (
        library TEXT NOT NULL, operation TEXT NOT NULL, payload TEXT NOT NULL,
        response TEXT NOT NULL, PRIMARY KEY(library, operation)
    )""",
    """CREATE TABLE versions (
        revision INTEGER PRIMARY KEY AUTOINCREMENT, period TEXT NOT NULL,
        batch_id TEXT UNIQUE NOT NULL, parent_id TEXT, manifest TEXT NOT NULL,
        published_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE simulated_notices (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, at TEXT NOT NULL
    )""",
)


def notice_prefix(dataset: str, library: Library, rule_id: str) -> str:
    # Fixed-width rule identity keeps grouping unambiguous even for IDs containing colons.
    return f"{dataset}:{library}:{sha256(rule_id.encode()).hexdigest()}:"


class Conflict(Exception):
    pass


class Store:
    def __init__(self, root: Path, symbols: list[str]):
        self.root = root.resolve()
        self.symbols = frozenset(symbols)
        (self.root / "database").mkdir(parents=True, mode=0o700, exist_ok=True)
        filename = self.root / "database" / "stock.sqlite3"
        if filename.resolve() != filename:
            raise ValueError("数据库路径不能包含符号链接")
        if filename.exists() and filename.stat().st_size:
            with closing(sqlite3.connect(filename.as_uri() + "?mode=ro", uri=True)) as source:
                source.execute("PRAGMA trusted_schema=OFF")
                current = source.execute("PRAGMA user_version").fetchone()[0]
                tables = {
                    row[0]
                    for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")
                }
                if current > SCHEMA_VERSION:
                    raise RuntimeError("数据库版本较新，请使用对应版本的观潮")
                if tables and (
                    not current or not {"identity", "preferences", "versions"}.issubset(tables)
                ):
                    raise ValueError("拒绝使用不属于观潮的资料库")
            if 0 < current < SCHEMA_VERSION:
                from services.foundation.backup import checkpoint

                checkpoint(self.root, "before-upgrade")
        self.engine = create_engine(
            URL.create("sqlite+pysqlite", database=str(filename)),
            connect_args={"check_same_thread": False, "timeout": 5},
            pool_size=4,
            max_overflow=2,
        )

        @event.listens_for(self.engine, "connect")
        def setup(db, _):
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA foreign_keys=ON")

        with self.engine.connect() as db:
            if db.exec_driver_sql("PRAGMA journal_mode=WAL").scalar_one() != "wal":
                raise RuntimeError("当前目录不支持本地 WAL 数据库")
        with self.transaction() as db:
            current = db.exec_driver_sql("PRAGMA user_version").scalar_one()
            if current > SCHEMA_VERSION:
                raise RuntimeError("数据库版本较新，请使用对应版本的观潮")
            if current == 0:
                for stmt in DDL:
                    db.exec_driver_sql(stmt)
                db.exec_driver_sql("INSERT INTO identity VALUES (?)", (uuid4().hex,))
                for library in ("personal", "demo"):
                    body = {
                        "revision": 0,
                        "groups": [
                            {"name": "自选", "symbols": symbols if library == "demo" else []}
                        ],
                        "alerts": [],
                    }
                    db.exec_driver_sql(
                        "INSERT INTO preferences VALUES (?,0,?)",
                        (library, json.dumps(body, ensure_ascii=False)),
                    )
                db.exec_driver_sql("PRAGMA user_version=1")
            if current < 2:
                db.exec_driver_sql("""CREATE TABLE runs (
                    id TEXT PRIMARY KEY, kind TEXT NOT NULL, created TEXT NOT NULL, report TEXT NOT NULL
                )""")
                db.exec_driver_sql("PRAGMA user_version=2")
            if current < 3:
                from services.research.schema import DDL as RESEARCH_DDL

                for stmt in RESEARCH_DDL:
                    db.exec_driver_sql(stmt)
                db.exec_driver_sql("PRAGMA user_version=3")
            if current < 4:
                from services.foundation.local_schema import DDL as IMPORT_DDL

                for stmt in IMPORT_DDL:
                    db.exec_driver_sql(stmt)
                db.exec_driver_sql("PRAGMA user_version=4")
            if current < 5:
                from services.following.journal import DDL as PILOT_DDL

                for stmt in PILOT_DDL:
                    db.exec_driver_sql(stmt)
                db.exec_driver_sql("PRAGMA user_version=5")
            self.identity: str = db.exec_driver_sql("SELECT id FROM identity").scalar_one()
        filename.chmod(0o600)

    @contextmanager
    def transaction(self):
        with self.engine.connect() as db:
            db.exec_driver_sql("BEGIN IMMEDIATE")
            try:
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise

    def close(self) -> None:
        self.engine.dispose()

    def preferences(self, library: Library) -> Preferences:
        with self.engine.connect() as db:
            raw = db.exec_driver_sql(
                "SELECT body FROM preferences WHERE library=?", (library,)
            ).scalar_one()
            return Preferences.model_validate_json(raw)

    def save(self, library: Library, prefs: Preferences, operation: str) -> Preferences:
        requested = {s for g in prefs.groups for s in g.symbols} | {a.symbol for a in prefs.alerts}
        if requested - self.symbols:
            raise ValueError("包含未知证券")
        payload = prefs.model_dump_json()
        with self.transaction() as db:
            old = db.exec_driver_sql(
                "SELECT payload, response FROM operations WHERE library=? AND operation=?",
                (library, operation),
            ).one_or_none()
            if old:
                if old.payload != payload:
                    raise Conflict("操作标识已用于其他请求")
                return Preferences.model_validate_json(old.response)
            saved = prefs.model_copy(update={"revision": prefs.revision + 1})
            body = saved.model_dump_json()
            count = db.exec_driver_sql(
                "UPDATE preferences SET revision=?, body=? WHERE library=? AND revision=?",
                (saved.revision, body, library, prefs.revision),
            ).rowcount
            if count != 1:
                raise Conflict("其他窗口已更新自选或提醒，请重新加载后再试")
            db.exec_driver_sql(
                "INSERT INTO operations VALUES (?,?,?,?)", (library, operation, payload, body)
            )
            return saved

    @staticmethod
    def _latest(db: Connection, period: str) -> dict[str, Any] | None:
        raw = db.exec_driver_sql(
            "SELECT manifest FROM versions WHERE period=? ORDER BY revision DESC LIMIT 1",
            (period,),
        ).scalar_one_or_none()
        return json.loads(raw) if raw else None

    def publish(self, entry: dict[str, Any], expected: str | None) -> dict[str, Any]:
        # Verification belongs before the short write transaction. Files are immutable.
        from services.market.history import verify_batch

        verify_batch(self.root, entry)
        with self.transaction() as db:
            previous = db.exec_driver_sql(
                "SELECT manifest FROM versions WHERE batch_id=?", (entry["id"],)
            ).scalar_one_or_none()
            if previous:
                saved = json.loads(previous)
                if saved != entry:
                    raise Conflict("同一批次的清单不一致")
                return saved
            current = self._latest(db, entry["period"])
            if (current and current["id"]) != expected:
                raise Conflict("历史批次已更新，请重新核验输入版本")
            db.exec_driver_sql(
                "INSERT INTO versions(period,batch_id,parent_id,manifest) VALUES (?,?,?,?)",
                (entry["period"], entry["id"], expected, json.dumps(entry, sort_keys=True)),
            )
        return entry

    def batch(self, period: str, batch_id: str | None = None) -> dict[str, Any] | None:
        with self.engine.connect() as db:
            if batch_id is None:
                return self._latest(db, period)
            raw = db.exec_driver_sql(
                "SELECT manifest FROM versions WHERE period=? AND batch_id=?",
                (period, batch_id),
            ).scalar_one_or_none()
            return json.loads(raw) if raw else None

    def record_check(self, kind: CheckKind, report: dict[str, Any]) -> Run:
        result = Run(
            id=uuid4().hex, kind=kind, created=datetime.now(UTC).isoformat(), report=report
        )
        with self.transaction() as db:
            db.exec_driver_sql(
                "INSERT INTO runs VALUES (?,?,?,?)",
                (
                    result.id,
                    kind,
                    result.created,
                    json.dumps(report, ensure_ascii=False, allow_nan=False),
                ),
            )
        return result

    def runs(self) -> list[Run]:
        with self.engine.connect() as db:
            rows = db.exec_driver_sql("SELECT * FROM runs ORDER BY rowid DESC LIMIT 20")
            return [
                Run(id=row.id, kind=row.kind, created=row.created, report=json.loads(row.report))
                for row in rows
            ]

    @staticmethod
    def _recent(db: Connection, prefix: str, at: str) -> list[TestNotice]:
        rows = db.exec_driver_sql(
            """SELECT id, title, at FROM simulated_notices
               WHERE substr(id,1,?)=? AND at<=? ORDER BY at DESC, id LIMIT 50""",
            (len(prefix), prefix, at),
        ).mappings()
        return [TestNotice.model_validate(row) for row in rows]

    def notices(self, dataset: str, library: Library, at: str) -> list[TestNotice]:
        with self.engine.connect() as db:
            return self._recent(db, f"{dataset}:{library}:", at)

    def alert_activity(self, dataset: str, library: Library, at: str) -> AlertActivity:
        """Match the rule revision, recent list and all-time rule state in one read."""
        prefix = f"{dataset}:{library}:"
        with self.engine.connect() as db:
            db.exec_driver_sql("BEGIN")
            raw = db.exec_driver_sql(
                "SELECT body FROM preferences WHERE library=?", (library,)
            ).scalar_one()
            saved = Preferences.model_validate_json(raw)
            current = {notice_prefix(dataset, library, rule.id): rule.id for rule in saved.alerts}
            latest = []
            if current:
                # Group before truncating the activity feed. A one-shot crossing can
                # be older than all 50 displayed receipts and is still consumed.
                length = len(next(iter(current)))
                rows = db.exec_driver_sql(
                    """SELECT substr(id,1,?), max(at) FROM simulated_notices
                        WHERE substr(id,1,?)=? AND at<=? GROUP BY 1 ORDER BY 1""",
                    (length, len(prefix), prefix, at),
                )
                latest = [
                    LastTrigger(ruleId=current[key], at=stamp)
                    for key, stamp in rows
                    if key in current
                ]
            return AlertActivity(
                library=library,
                at=at,
                revision=saved.revision,
                latest=latest,
                recent=self._recent(db, prefix, at),
            )

    def record_notice(
        self, notice_id: str, title: str, at: str, *, library: Library, revision: int
    ) -> bool:
        with self.transaction() as db:
            if (
                db.exec_driver_sql(
                    "SELECT revision FROM preferences WHERE library=?", (library,)
                ).scalar_one()
                != revision
            ):
                return False
            return (
                db.exec_driver_sql(
                    "INSERT OR IGNORE INTO simulated_notices VALUES (?,?,?)",
                    (notice_id, title, at),
                ).rowcount
                == 1
            )
