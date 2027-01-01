"""Durable claim before evaluation and consumption before disclosure.

One closed synthetic family. Parent, fork and reviewer cannot rename the scope.
There are no user-selected files, passwords, live signals or remote calls here.
"""

import json
import re
import sqlite3
from typing import Any, Literal

from .p2_year import NAMES, REGISTRATION, VERSION, as_files, digest, review, sample, stable
from .pilot_holdout import AlreadySeen

SNAPSHOT = "47cf0fa08db088abb593c2be45db69481e1cb877db78ce7a3bd36ed5602758eb"
CLAIM = stable(
    dict(
        family=VERSION,
        registration=REGISTRATION,
        names=NAMES,
        begin="2026-01-01",
        end="2026-12-31",
        versions=["B1", "B2"],
        snapshot=SNAPSHOT,
    )
)
type Owner = Literal["B", "B-copy", "D"]


def _identity(operation: str, owner: Owner) -> tuple[str, str, str]:
    if type(operation) is not str or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", operation):
        raise ValueError("申请标识不符合约定")
    if type(owner) is not str or owner not in ("B", "B-copy", "D"):
        raise ValueError("未知申请人")
    return operation, owner, CLAIM


def _acquire(db: sqlite3.Connection) -> None:
    if db.in_transaction or db.autocommit != sqlite3.LEGACY_TRANSACTION_CONTROL:
        raise ValueError("需要独立的演练事务")
    db.execute("BEGIN IMMEDIATE")


def reserve(db: sqlite3.Connection, operation: str, owner: Owner) -> None:
    """Durably reserve before inspecting outcomes, including gaps and both variants."""
    identity = _identity(operation, owner)
    if db.in_transaction:
        raise ValueError("需要独立的演练事务")
    with db:
        _acquire(db)
        db.execute("""CREATE TABLE IF NOT EXISTS year_claim (
            slot INTEGER PRIMARY KEY CHECK (slot=1),
            operation TEXT NOT NULL, owner TEXT NOT NULL, scope TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS year_result (
            slot INTEGER PRIMARY KEY CHECK (slot=1),
            body TEXT NOT NULL, seal TEXT NOT NULL
        )""")
        existing = db.execute("SELECT operation,owner,scope FROM year_claim").fetchone()
        if existing is None:
            if db.execute("SELECT 1 FROM year_result").fetchone() is not None:
                raise ValueError("已有披露记录但登记不全")
            db.execute("INSERT INTO year_claim VALUES (1,?,?,?)", identity)
        elif tuple(existing) != identity:
            raise AlreadySeen("同谱系两个版本已共同占用整年区间，不能拆分重领")


def _consume(db: sqlite3.Connection, operation: str, owner: Owner) -> str:
    identity = _identity(operation, owner)
    with db:
        _acquire(db)
        claim = db.execute("SELECT operation,owner,scope FROM year_claim WHERE slot=1").fetchone()
        if not claim or tuple(claim) != identity:
            raise AlreadySeen("领取资格不符")
        old = db.execute("SELECT body,seal FROM year_result WHERE slot=1").fetchone()
        if old is not None:
            body, seal = old
            if type(body) is not str or digest((*identity, body)) != seal:
                raise ValueError("封存记录不一致，禁止重算")
        else:
            book = sample()
            if digest(as_files(book)) != SNAPSHOT:
                raise ValueError("与已登记四表不一致")
            result = review(book)
            body = stable(result)
            db.execute("INSERT INTO year_result VALUES(1,?,?)", (body, digest((*identity, body))))
    # Never return uncommitted observations. An interrupted transaction can be
    # retried only by the original owner of the already committed reservation.
    return body


def disclose(db: sqlite3.Connection, operation: str, owner: Owner) -> dict[str, Any]:
    reserve(db, operation, owner)
    return json.loads(_consume(db, operation, owner))
