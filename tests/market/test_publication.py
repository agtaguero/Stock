"""Exercise the real SQLite manifest around hard process exits (0.1 / M10)."""

import multiprocessing
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from sqlalchemy import event

from services.foundation.lock import directory_lock
from services.foundation.storage import Conflict, Store
from services.market.history import read_batch, write_batch

SYMBOL = "DEMO01"


def minute(price=3537, revision=1):
    timestamp = "2026-12-29T10:33:00+08:00"
    return dict(
        instrument_id=SYMBOL,
        session_date="2026-12-29",
        minute="10:32:00",
        open_fen=price,
        high_fen=price,
        low_fen=price,
        close_fen=price,
        volume_shares=564_200,
        amount_fen=price * 564_200,
        revision=revision,
        quality="ok",
        published_at=timestamp,
        received_at=timestamp,
        available_at=timestamp,
    )


def interrupt(root: Path, phase: str) -> None:
    # This runs only in an isolated child on the test's empty directory. Bypass
    # finally/close handlers so the next connection must exercise WAL recovery.
    with directory_lock(root):
        store = Store(root, [SYMBOL])
        entry = write_batch(root, [minute()], period="minute")
        if phase == "file":
            os._exit(71)

        @event.listens_for(store.engine, "after_cursor_execute")
        def lose_process(conn, cursor, statement, parameters, context, executemany):
            if phase == "uncommitted" and statement.lstrip().startswith("INSERT INTO versions"):
                os._exit(72)

        store.publish(entry, None)
        os._exit(73)


def test_recover_each_publication_boundary_and_keep_previous_input(tmp_path):
    legacy = tmp_path / "legacy"
    legacy.mkdir()
    marker = legacy / "marker"
    marker.write_bytes(b"untouched")
    root = tmp_path / "current"
    context = multiprocessing.get_context("spawn")
    identity = None
    for phase, code in (("file", 71), ("uncommitted", 72), ("no_receipt", 73)):
        worker = context.Process(target=interrupt, args=(root, phase))
        worker.start()
        worker.join(timeout=30)
        if worker.is_alive():
            worker.terminate()
            worker.join(timeout=5)
            pytest.fail("interrupted publication did not exit")
        assert worker.exitcode == code
        worker.close()
        with directory_lock(root):
            with pytest.raises(RuntimeError, match="已有后台"), directory_lock(root):
                pytest.fail("second collector acquired the same directory")
            store = Store(root, [SYMBOL])
            try:
                identity = identity or store.identity
                assert store.identity == identity
                visible = store.batch("minute")
                if phase != "no_receipt":
                    assert visible is None
                    continue
                entry = write_batch(root, [minute()], period="minute")
                assert visible == entry == store.publish(entry, None)
                revised = write_batch(root, [minute(3538, 2)], period="minute")
                assert store.batch("minute") == entry
                with pytest.raises(Conflict):
                    store.publish(revised, None)
                assert store.publish(revised, entry["id"]) == revised
                assert store.publish(entry, None) == entry  # lost receipt, now stale
                assert store.batch("minute") == revised
                assert read_batch(root, store.batch("minute", entry["id"])) == [minute()]
                with store.engine.connect() as db:
                    chain = db.exec_driver_sql(
                        "SELECT batch_id, parent_id FROM versions ORDER BY revision"
                    ).all()
                    assert chain == [(entry["id"], None), (revised["id"], entry["id"])]
            finally:
                store.close()
    assert list(legacy.iterdir()) == [marker] and marker.read_bytes() == b"untouched"


def test_two_competing_updates_publish_one_child(tmp_path):
    store = Store(tmp_path, [SYMBOL])
    try:
        first = write_batch(tmp_path, [minute()], period="minute")
        store.publish(first, None)
        choices = [
            write_batch(tmp_path, [minute(price, 2)], period="minute") for price in (3536, 3538)
        ]

        def attempt(entry):
            try:
                return store.publish(entry, first["id"])
            except Conflict:
                return None

        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(attempt, choices))
        assert outcomes.count(None) == 1
        assert store.batch("minute") == next(result for result in outcomes if result is not None)
        assert store.batch("minute", first["id"]) == first
    finally:
        store.close()
