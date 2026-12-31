"""Consistent SQLite backups and restore into a new, verified directory.

A database snapshot pins every immutable file to copy. No credential, browser
profile, cache, orphan, or other neighbouring file is ever selected by a glob.
"""

import hashlib
import json
import os
import shutil
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from packages.contracts.schema import Preferences
from services.market.history import verify_batch

DATABASE = Path("database/stock.sqlite3")
RECEIPT = "guanchao-backup.json"
FORMAT = "guanchao.sqlite-parquet/1"


def _digest(file: Path) -> str:
    with file.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def _regular(root: Path, rel: Path) -> Path:
    file = root / rel
    if file.resolve() != file or not file.is_relative_to(root) or not file.is_file():
        raise ValueError("备份路径无效或包含符号链接")
    return file


def inspect_database(file: Path) -> tuple[int, str, list[dict]]:
    from services.foundation.storage import SCHEMA_VERSION

    with closing(sqlite3.connect(file.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("事务库完整性校验未通过")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if not 1 <= version <= SCHEMA_VERSION:
            raise ValueError("该备份版本当前无法恢复")
        identities = db.execute("SELECT id FROM identity").fetchall()
        if len(identities) != 1:
            raise ValueError("资料库标识异常")
        prefs = db.execute("SELECT library,revision,body FROM preferences").fetchall()
        if {r[0] for r in prefs} != {"demo", "personal"}:
            raise ValueError("备份缺少个人库或演示库")
        for _, revision, body in prefs:
            if Preferences.model_validate_json(body).revision != revision:
                raise ValueError("自选版本不一致")
        versions = []
        previous = {}
        for period, identifier, parent, raw in db.execute(
            "SELECT period,batch_id,parent_id,manifest FROM versions ORDER BY revision"
        ):
            item = json.loads(raw)
            if (
                parent != previous.get(period)
                or identifier != item["id"]
                or period != item["period"]
            ):
                raise ValueError("历史版本引用断开")
            previous[period] = identifier
            versions.append(item)
        return version, identities[0][0], versions


def _copy(source: Path, destination: Path, *, restoring: bool) -> dict:
    source = source.resolve(strict=True)
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("目标必须为尚不存在的新目录")
    destination = destination.resolve()
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    original = _regular(source, DATABASE)
    with TemporaryDirectory(dir=destination.parent, prefix=".stock-stage-") as temporary:
        stage = Path(temporary).resolve()
        target = stage / DATABASE
        target.parent.mkdir(mode=0o700)
        if restoring:
            receipt = json.loads(_regular(source, Path(RECEIPT)).read_text(encoding="utf-8"))
            shutil.copyfile(original, target)
            if receipt["format"] != FORMAT or _digest(target) != receipt["database_sha256"]:
                raise ValueError("备份库校验值不一致")
        else:
            # The online backup API includes committed WAL pages even before checkpoint.
            with (
                closing(sqlite3.connect(original.as_uri() + "?mode=ro", uri=True)) as live,
                closing(sqlite3.connect(target)) as frozen,
            ):
                live.backup(frozen, pages=256)
                frozen.execute("PRAGMA journal_mode=DELETE")
        target.chmod(0o600)
        version, identity, entries = inspect_database(target)
        for entry in entries:
            verify_batch(source, entry)
            rel = Path(entry["path"])
            path = _regular(source, rel)
            saved = stage / rel
            saved.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copyfile(path, saved)
            saved.chmod(0o600)
            verify_batch(stage, entry)
        if restoring:
            if (
                receipt["database"] != identity
                or receipt["schema"] != version
                or receipt["batches"] != len(entries)
            ):
                raise ValueError("备份目录与清单不一致")
            # A restored copy may coexist with the original scheduler. It must not
            # inherit its authority, including a grant to work unattended.
            if version >= 3:
                with closing(sqlite3.connect(target)) as restored:
                    restored.execute("PRAGMA trusted_schema=OFF")
                    restored.execute(
                        "INSERT OR REPLACE INTO research_authority VALUES (1,'restored')"
                    )
                    if version >= 5:
                        from services.following.journal import on_restore

                        on_restore(restored)
                    restored.commit()
        else:
            receipt = {
                "format": FORMAT,
                "database": identity,
                "schema": version,
                "database_sha256": _digest(target),
                "batches": len(entries),
                "created": datetime.now(UTC).isoformat(),
            }
            (stage / RECEIPT).write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        if os.name != "nt":
            for path in [*sorted(stage.rglob("*"), reverse=True), stage]:
                fd = os.open(path, os.O_RDONLY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
        if destination.exists() or destination.is_symlink():
            raise FileExistsError("目标目录已被使用")
        stage.rename(destination)
        if os.name != "nt":
            parent = os.open(destination.parent, os.O_RDONLY)
            try:
                os.fsync(parent)
            finally:
                os.close(parent)
    return receipt


def backup(source: Path, destination: Path) -> dict:
    return _copy(source, destination, restoring=False)


def restore(source: Path, destination: Path) -> dict:
    return _copy(source, destination, restoring=True)


def checkpoint(root: Path, purpose: str = "manual") -> dict:
    parent = root / "backups"
    if parent.is_symlink():
        raise ValueError("备份目录不可使用符号链接")
    label = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + purpose + "-" + uuid4().hex[:8]
    receipt = backup(root, parent / label)
    return {
        "folder": "backups/" + label,
        "batches": receipt["batches"],
        "created": receipt["created"],
    }
