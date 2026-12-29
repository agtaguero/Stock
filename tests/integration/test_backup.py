"""Only disposable databases, local simulated prices and temporary paths."""

import json
import sqlite3
import subprocess
import sys
from contextlib import closing

import pytest

from services.foundation.backup import DATABASE, RECEIPT, backup, restore
from services.foundation.storage import Store
from services.market.history import demo_batch, write_batch


def test_online_snapshot_freezes_only_authoritative_rows(tmp_path):
    root = tmp_path / "source"
    destination = tmp_path / "copy"
    with closing(Store(root, ["DEMO01"])) as store:
        entry = write_batch(root, demo_batch()[:6])
        store.publish(entry, None)
        prefs = store.preferences("personal")
        prefs.groups[0].symbols = ["DEMO01"]
        saved = store.save("personal", prefs, "test0001")
        store.record_check("fixture", {"dataset_id": "one"})
        (root / "secret").write_text("not part of the backup")
        (root / "market/orphan.parquet").write_bytes(b"orphan")
        receipt = backup(root, destination)
        assert receipt["batches"] == 1
        assert not (destination / "secret").exists()
        assert not (destination / "market/orphan.parquet").exists()
        store.record_check("fixture", {"dataset_id": "two"})
        saved.groups[0].symbols = []
        store.save("personal", saved, "test0002")
    recovered = tmp_path / "recovered"
    restore(destination, recovered)
    with closing(Store(recovered, ["DEMO01"])) as check:
        assert check.identity == receipt["database"]
        assert check.preferences("personal").groups[0].symbols == ["DEMO01"]
        assert [r.report for r in check.runs()] == [{"dataset_id": "one"}]
        assert check.batch("day") == entry
    with pytest.raises(FileExistsError):
        restore(destination, root)
    with pytest.raises(FileExistsError):
        backup(root, destination)
    with closing(Store(root, ["DEMO01"])) as check:
        assert check.preferences("personal").groups[0].symbols == []
    (destination / entry["path"]).write_bytes(b"partial")
    with pytest.raises(ValueError):
        restore(destination, tmp_path / "damaged")
    assert not (tmp_path / "damaged").exists()


def test_wrong_database_or_checksum_never_replaces_a_directory(tmp_path):
    source = tmp_path / "original"
    with closing(Store(source, ["DEMO01"])):
        backup(source, tmp_path / "copy")
    db = tmp_path / "copy" / DATABASE
    db.write_bytes(db.read_bytes()[:-7])
    with pytest.raises(ValueError, match="校验"):
        restore(tmp_path / "copy", tmp_path / "restored")
    assert not (tmp_path / "restored").exists()
    file = tmp_path / "different" / DATABASE
    file.parent.mkdir(parents=True)
    with closing(sqlite3.connect(file)) as raw:
        raw.execute("CREATE TABLE unrelated(name TEXT)")
    before = file.read_bytes()
    with pytest.raises(ValueError, match="不属于"):
        Store(tmp_path / "different", [])
    assert file.read_bytes() == before


def test_v1_migration_takes_a_recoverable_snapshot_and_rejects_downgrade(tmp_path):
    base = tmp_path / "base"
    with closing(Store(base, ["DEMO01"])) as store:
        identity = store.identity
    with closing(sqlite3.connect(base / DATABASE)) as db:
        db.execute("DROP TABLE runs")
        db.execute("PRAGMA user_version=1")
    with closing(Store(base, ["DEMO01"])) as store:
        assert store.identity == identity
        assert store.runs() == []
    copies = list((base / "backups").glob("*-before-upgrade-*"))
    assert len(copies) == 1
    assert json.loads((copies[0] / RECEIPT).read_text())["schema"] == 1
    restore(copies[0], tmp_path / "recovered-v1")
    with closing(sqlite3.connect(tmp_path / "recovered-v1" / DATABASE)) as db:
        assert db.execute("PRAGMA user_version").fetchone() == (1,)
    with closing(sqlite3.connect(base / DATABASE)) as db:
        db.execute("PRAGMA user_version=999")
    with pytest.raises(RuntimeError, match="较新"):
        Store(base, [])


def test_cli_restore_requires_a_new_directory(tmp_path):
    base = tmp_path / "private source"
    with closing(Store(base, ["DEMO01"])):
        pass
    copy = tmp_path / "backup"
    cmd = [sys.executable, "-m", "apps.server", "--data-dir"]
    subprocess.run([*cmd, str(base), "--backup-to", str(copy)], check=True)
    subprocess.run([*cmd, str(tmp_path / "clean"), "--restore-from", str(copy)], check=True)
    assert (tmp_path / "clean" / DATABASE).exists()
    assert subprocess.run([*cmd, str(base), "--restore-from", str(copy)]).returncode != 0
