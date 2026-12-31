"""Pre-commit crash, post-commit crash, duplicate and revoked disclosure."""

import json
import sqlite3
from contextlib import closing

import pytest

from services.quant import pilot_holdout
from services.quant.pilot_study import WINDOWS
from tests.performance.p2_holdout import (
    ACTORS,
    INTERRUPTED,
    compete,
    disclose,
    exercise,
    initialize,
)


def test_two_processes_one_committed_trial_after_abrupt_exit():
    assert exercise() == {
        "requests": 2,
        "claims": 1,
        "recovered": True,
        "retryReused": True,
        "overlapBlocked": True,
        "revocationBlocked": True,
        "observations": 6,
        "grossBp": 560,
        "costBp": 140,
        "netBp": 420,
        "benchmarkBp": 500,
        "orders": 0,
        "externalRequests": 0,
    }


def test_interruption_before_commit_has_no_claim_or_receipt(tmp_path):
    path = tmp_path / "private.sqlite"
    with closing(sqlite3.connect(path)) as db:
        initialize(db)
    assert compete(path, before=True) == {"parent": INTERRUPTED}
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("PRAGMA quick_check").fetchall() == [("ok",)]
        assert not db.execute(
            "SELECT name FROM sqlite_master WHERE name IN ('pilot_result','pilot_scope')"
        ).fetchall()
        assert not db.execute("SELECT * FROM disclosures").fetchall()
        original = pilot_holdout.release(db, *ACTORS["parent"], WINDOWS)
        assert disclose(db, "parent", ACTORS["parent"][0]) == original


def test_wrong_recipient_no_recalculation_and_revocation(monkeypatch):
    with closing(sqlite3.connect(":memory:")) as db:
        initialize(db)
        original = pilot_holdout.release(db, *ACTORS["child"], WINDOWS)

        def fail(_):
            pytest.fail("replayed an already consumed holdout")

        monkeypatch.setattr(pilot_holdout, "evaluate", fail)
        op = ACTORS["child"][0]
        for actor, operation in (("parent", op), ("parent", ACTORS["parent"][0]), ("unknown", op)):
            with pytest.raises(PermissionError):
                disclose(db, actor, operation)
        assert not db.execute("SELECT * FROM disclosures").fetchall()
        assert disclose(db, "child", op) == original
        assert disclose(db, "child", op) == original
        with db:
            db.execute("UPDATE recipients SET enabled=0")
        with pytest.raises(PermissionError):
            disclose(db, "child", op)
        assert db.execute("SELECT actor,operation FROM disclosures").fetchall() == [("child", op)]


@pytest.mark.parametrize("idx", (0, 1, 6))
def test_do_not_accept_or_repair_damaged_sealed_evidence(idx):
    with closing(sqlite3.connect(":memory:")) as db:
        initialize(db)
        pilot_holdout.release(db, *ACTORS["parent"], WINDOWS)
        stored = json.loads(db.execute("SELECT result FROM pilot_result").fetchone()[0])
        stored[idx]["gross"] += 1
        damaged = json.dumps(stored)
        with db:
            db.execute("UPDATE pilot_result SET result=?", (damaged,))
        with pytest.raises(ValueError):
            disclose(db, "parent", ACTORS["parent"][0])
        assert not db.execute("SELECT * FROM disclosures").fetchall()
        assert db.execute("SELECT result FROM pilot_result").fetchone() == (damaged,)
