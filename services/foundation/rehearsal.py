"""Isolated stores for offline exercises. No connection to the user's application data."""

import sqlite3
from abc import ABC, abstractmethod
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Self
from uuid import uuid4

_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def second(instant: datetime) -> int:
    if not isinstance(instant, datetime) or instant.utcoffset() is None or instant.microsecond:
        raise ValueError("演练时钟须用带时区的整秒")
    delta = instant.astimezone(UTC) - _EPOCH
    return delta.days * 86400 + delta.seconds


class ClockStore:
    """A monotone, serialized test clock with a distinct namespace for each restored copy."""

    _name: str
    _app_id: int
    _tables: dict[str, str]

    def __init__(self, folder: Path):
        path = folder / self._name
        if path.is_symlink() or (path.exists() and path.stat().st_nlink > 1):
            raise ValueError("演练不能使用链接文件")
        self._db = sqlite3.connect(path, timeout=8)
        self._db.row_factory = sqlite3.Row
        try:
            with self._db as db:
                db.execute("PRAGMA foreign_keys=ON")
                db.execute("BEGIN IMMEDIATE")
                kind = db.execute("PRAGMA application_id").fetchone()[0]
                existing = {
                    r[0] for r in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")
                }
                if not kind and not existing:
                    db.execute(f"PRAGMA application_id={self._app_id}")
                    db.execute(
                        "CREATE TABLE clock (singleton INTEGER PRIMARY KEY CHECK(singleton=1), scope TEXT NOT NULL, stamp INTEGER NOT NULL) STRICT"
                    )
                    db.execute("INSERT INTO clock VALUES(1,?,-1)", (uuid4().hex,))
                    for ddl in self._tables.values():
                        db.execute(ddl)
                elif kind != self._app_id or existing != {"clock", *self._tables}:
                    raise ValueError("意外的数据库，拒绝演练")
                self._scope: str = db.execute("SELECT scope FROM clock").fetchone()[0]
        except BaseException:
            self._db.close()
            raise

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_) -> None:
        self._db.close()

    @contextmanager
    def _at(self, at: datetime) -> Iterator[sqlite3.Connection]:
        stamp = second(at)
        with self._db as db:
            db.execute("BEGIN IMMEDIATE")
            if (
                db.execute(
                    "UPDATE clock SET stamp=? WHERE scope=? AND stamp<=?",
                    (stamp, self._scope, stamp),
                ).rowcount
                != 1
            ):
                raise ValueError("演练副本已更换或时钟倒退")
            yield db


class RestorableStore(ClockStore, ABC):
    """Restore only into a new file, with all live authority removed in memory."""

    @staticmethod
    @abstractmethod
    def _disable(db: sqlite3.Connection) -> None: ...

    def restore(self, folder: Path) -> None:
        tmp = sqlite3.connect(":memory:")
        try:
            self._db.backup(tmp)
            with tmp:
                tmp.execute("PRAGMA foreign_keys=ON")
                self._disable(tmp)
                tmp.execute("UPDATE clock SET scope=?", (uuid4().hex,))
            path = folder / self._name
            with path.open("xb"):
                pass
            dest = sqlite3.connect(path)
            try:
                tmp.backup(dest)
            finally:
                dest.close()
        finally:
            tmp.close()
