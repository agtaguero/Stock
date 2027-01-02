"""Isolated cross-year rollover, using only previously defined synthetic service protocols."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
from itertools import product
from threading import Barrier

import pytest

from packages.contracts.research import ResearchCharge
from services.market.instruments import SHANGHAI
from services.research.p2_attempts import Assignment, project
from services.research.p2_cloud_boundaries import (
    MIDNIGHT,
    POLICIES,
    USE,
    Bill,
    BoundaryStudy,
    Eligibility,
    c_refused,
)
from services.research.p2_reservations import EPOCH, PROVIDERS, Reading
from services.research.pilot_cloud import Blocked
from tests.performance.p2_cloud_boundaries import OUT, TIMES, prepare, reference, run_case
from tests.performance.p2_reconcile import reply

ALL = ("early", "early", "early")
NONE = ("missing", "missing", "missing")


def test_frozen_archive_covers_all_orders_including_zero_cost_pending():
    archive = json.loads(OUT.read_text(encoding="utf-8"))
    assert archive["calls"] == {"oldB": 4, "oldD": 2, "new": 0}
    assert archive["totals"] == dict(cases=500, manager=40, independent=100, both=8)
    assert archive["capFen"] == 500 and archive["janFen"] == 0
    assert archive["cDenied"] is True and c_refused()
    assert archive["localFallback"] is False
    assert archive["orders"] == archive["externalRequests"] == archive["spentFen"] == 0
    assert len(archive["balances"]) == 8 and len(archive["cases"]) == 125
    for times, case in zip(product(TIMES, repeat=3), archive["cases"], strict=True):
        assert tuple(case["times"]) == times and tuple(case["access"]) == POLICIES
        for policy in POLICIES:
            snapshots = [archive["balances"][i] for i in case["balances"]]
            assert dict(snapshots=snapshots, access=case["access"][policy]) == reference(
                times, policy
            )


@pytest.mark.parametrize("policy", POLICIES)
@pytest.mark.parametrize("times", [ALL, NONE, ("before", "after", "late")])
def test_reopen_matrix_does_not_call_a_model_or_access_a_user_store(
    tmp_path, policy, times, monkeypatch
):
    def forbidden(*args, **kwargs):
        pytest.fail("Unexpected external dependency")

    for path in (
        "socket.getaddrinfo",
        "socket.socket.connect",
        "subprocess.Popen",
        "services.research.model_probe.probe_local",
        "sqlalchemy.create_engine",
    ):
        monkeypatch.setattr(path, forbidden)
    assert run_case(tmp_path, times, policy) == reference(times, policy)


def test_hard_exit_in_same_second_bills_equal_but_eligibility_differs(tmp_path):
    before = ("early", "before", "before")
    after = ("early", "after", "after")
    observations = []
    for i, times in enumerate((before, after)):
        folder = tmp_path / str(i)
        folder.mkdir()
        observations.append(run_case(folder, times, "valid", forced=True))
    prior, later = observations
    assert prior["snapshots"][0]["heldFen"] == 0
    assert later["snapshots"][0]["heldFen"] == 350
    assert prior["snapshots"][1:] == later["snapshots"][1:]
    assert prior["access"] == [True, True, True, True]
    assert later["access"] == [True, False, False, False]


def test_free_meter_holds_a_slot_until_confirmed_and_cannot_be_replaced_by_d(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as study:
        bills = prepare(study, ("missing", "early", "early"))
        study.recover(MIDNIGHT)
        original = study.balance(MIDNIGHT)
        assert (original.december, original.held, original.seats, original.units) == (260, 0, 1, 2)
        assert original.remaining == 500
        study.recheck()
        status = study.review()
        assert status.independent and not status.manager
        assert study.meter(bills[0], USE + 1) == "recorded"
        assert study.balance(USE + 1).seats == 0
        assert study.decision(USE + 1) == status


def test_cannot_skip_authorization_or_takeover_and_old_connection_is_fenced(tmp_path):
    with BoundaryStudy(tmp_path, "revoked") as old:
        bill = prepare(old, NONE)[1]
        with pytest.raises(Blocked, match="接管"):
            old.review()
        with pytest.raises(Blocked, match="尚未接管"):
            old.recheck()
        with pytest.raises(Blocked):
            BoundaryStudy(tmp_path, "valid")
        with BoundaryStudy(tmp_path, "revoked") as new:
            new.recover(MIDNIGHT)
            with pytest.raises(Blocked):
                old.meter(bill, MIDNIGHT)
            assert new.meter(bill, MIDNIGHT) == "recorded"
            with pytest.raises(Blocked):
                new.review()
            new.recheck()
            assert not new.review().manager
            with pytest.raises(ValueError):
                new.balance(MIDNIGHT)
            with pytest.raises(Blocked):
                new.issue("openai", "verdict", USE)


def test_restored_copy_cannot_erase_unpaid_holds_or_adopt_original_receipt(tmp_path):
    clone = tmp_path / "copy"
    clone.mkdir()
    with BoundaryStudy(tmp_path, "valid") as original:
        bills = prepare(original, ("early", "early", "missing"))
        original.restore(clone)
    with BoundaryStudy(clone, "valid") as study:
        study.recover(MIDNIGHT)
        with pytest.raises(Blocked):
            study.meter(bills[2], MIDNIGHT)
        assert study.balance(MIDNIGHT).held == 150
        study.recheck()
        assert study.review() == Eligibility(False, False, False)
    with BoundaryStudy(tmp_path, "valid") as original:
        original.recover(MIDNIGHT)
        original.recheck()
        assert original.review().manager


@pytest.mark.parametrize("field", ("fen", "units", "reference"))
def test_same_request_conflict_never_overwrites_and_blocks_use(tmp_path, field):
    with BoundaryStudy(tmp_path, "valid") as study:
        b = prepare(study, ALL)[1]
        before = study.balance(MIDNIGHT)
        altered = (
            replace(b, fen=121)
            if field == "fen"
            else replace(b, reading=replace(b.reading, **{field: 3}))
        )
        assert study.meter(altered, MIDNIGHT) == "conflict"
        assert study.meter(b, MIDNIGHT) == "duplicate"
        assert study.balance(MIDNIGHT) == before
        study.recover(MIDNIGHT)
        study.recheck()
        assert study.review() == Eligibility(True, False, True)


def test_meter_cannot_be_applied_to_different_copy_channel_or_tool(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as study:
        b = prepare(study, NONE)[1]
        ticket = b.reading.ticket
        original = study.balance(MIDNIGHT)
        for variation in (
            dict(copy="other"),
            dict(scope=replace(ticket.scope, provider="qwen")),
            dict(pin=replace(ticket.pin, revision="another")),
            dict(number=3),
            dict(sent=ticket.sent + 1),
            dict(operation="other"),
        ):
            forged = replace(b, reading=replace(b.reading, ticket=replace(ticket, **variation)))
            with pytest.raises(Blocked):
                study.meter(forged, MIDNIGHT)
        assert study.balance(MIDNIGHT) == original


def test_zero_extra_route_rejects_extra_fee_and_simulated_overrun_freezes_metered_route(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as study:
        unpaid, charge, _ = prepare(study, NONE)
        with pytest.raises(Blocked):
            replace(unpaid, fen=1)
        for bad in (True, 1.0, -1, 1_000_001, None):
            with pytest.raises(Blocked):
                replace(charge, fen=bad)
        assert study.meter(unpaid, MIDNIGHT) == "recorded"
        assert study.meter(replace(charge, fen=201), MIDNIGHT) == "recorded"
        study.recover(MIDNIGHT)
        result = study.balance(MIDNIGHT)
        assert (result.december, result.held, result.excess) == (251, 150, 1)
        study.recheck()
        assert not study.review().manager


def test_disconnected_or_invalid_response_cannot_borrow_a_valid_bill(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as study:
        ticket = study.issue("qwen", "tool", MIDNIGHT - 12)
        assert ticket
        stamp = MIDNIGHT - 11
        data = reply("qwen", "tool")
        assert study.receive(ticket, [data[:30]], stamp) == "incomplete"
        assert study.meter(Bill(Reading(ticket, 81, 1), 20), stamp) == "recorded"
        assert study.receive(ticket, [data], stamp) == "recorded"
        assert not study.tool("qwen", stamp)
        assert study.issue("qwen", "verdict", MIDNIGHT - 6) is None
        assert study.balance(MIDNIGHT - 6).december == 20


def test_synthetic_fee_and_meter_share_one_write_transaction(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as study:
        b = prepare(study, NONE)[1]
        before = study.balance(MIDNIGHT)
        db = study._book._db
        db.execute("""CREATE TEMP TRIGGER refuse BEFORE UPDATE OF actual_fen ON costs
                   BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END""")
        with pytest.raises(sqlite3.IntegrityError, match="fixture rollback"):
            study.meter(b, MIDNIGHT)
        assert study.balance(MIDNIGHT) == before
        db.execute("DROP TRIGGER refuse")
        assert study.meter(b, MIDNIGHT) == "recorded"
        assert study.balance(MIDNIGHT).held == 150


def test_two_concurrent_workers_submit_one_meter_and_one_bill(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as old:
        b = prepare(old, NONE)[2]
        old.recover(MIDNIGHT)
    barrier = Barrier(2)

    def submit(_):
        with BoundaryStudy(tmp_path, "valid") as run:
            barrier.wait(timeout=10)
            return run.meter(b, MIDNIGHT)

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(submit, range(2))) == ["duplicate", "recorded"]
    with BoundaryStudy(tmp_path, "valid") as result:
        balance = result.balance(MIDNIGHT)
        assert (balance.december, balance.held, balance.seats) == (140, 200, 2)


def test_existing_attempt_projection_reads_equivalent_month_and_no_double_count(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as study:
        bills = prepare(study, NONE)
        study.recover(MIDNIGHT)
        for bill in (*bills, None):
            assignments, entries = [], []
            for p in PROVIDERS:
                rows = study._book._db.execute(
                    """SELECT * FROM calls JOIN costs USING(number)
                       WHERE provider=? ORDER BY number""",
                    (p,),
                ).fetchall()
                route = "openai-subscription" if p == "openai" else p + "-metered"
                ids = tuple(str(r["number"]) for r in rows)
                assignments.append(Assignment(p, route, "waiting", 2, ids[-1], ids))
                for row in rows:
                    sent = (EPOCH + timedelta(seconds=row["sent"])).astimezone(SHANGHAI)
                    entries.append(
                        ResearchCharge(
                            request=str(row["number"]),
                            job=p,
                            plan=3,
                            month=sent.strftime("%Y-%m"),
                            stage=row["stage"],
                            reservedFen=row["maximum"],
                            actualFen=row["actual_fen"],
                            updated=sent.isoformat(),
                        )
                    )
            independent = project(3, assignments, entries, include_older=False)
            actual = study.balance(MIDNIGHT)
            assert [m["month"] for m in independent["months"]] == ["2026-12"]
            assert independent["settledFen"] == actual.december
            assert independent["heldFen"] == actual.held
            assert independent["pending"] == actual.seats
            if bill:
                assert study.meter(bill, MIDNIGHT) == "recorded"


def test_reopening_cannot_file_late_reading_before_taking_over(tmp_path):
    with BoundaryStudy(tmp_path, "valid") as old:
        bills = prepare(old, ("before", "missing", "early"))
    with BoundaryStudy(tmp_path, "valid") as reopened:
        with pytest.raises(Blocked, match="须先接管"):
            reopened.meter(bills[1], MIDNIGHT)
        with pytest.raises(Blocked, match="须先接管"):
            reopened.receive(bills[1].reading.ticket, [], MIDNIGHT)
        reopened.recover(MIDNIGHT)
        assert reopened.balance(MIDNIGHT).held == 200
        assert reopened.meter(bills[1], MIDNIGHT) == "recorded"
        reopened.recheck()
        assert reopened.review() == Eligibility(True, False, True)


def test_same_second_writer_races_authoritative_takeover(tmp_path):
    start = Barrier(2)
    ready = Barrier(2)

    def writer():
        with BoundaryStudy(tmp_path, "valid") as old:
            bill = prepare(old, ("early", "missing", "early"))[1]
            start.wait(timeout=12)
            ready.wait(timeout=12)
            try:
                return bill, old.meter(bill, MIDNIGHT)
            except Blocked:
                return bill, "fenced"

    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(writer)
        start.wait(timeout=12)
        with BoundaryStudy(tmp_path, "valid") as successor:
            ready.wait(timeout=12)
            successor.recover(MIDNIGHT)
            bill, state = future.result(timeout=12)
            first = state == "recorded"
            assert state in ("recorded", "fenced")
            assert successor.balance(MIDNIGHT).held == (0 if first else 200)
            assert successor.meter(bill, MIDNIGHT) == ("duplicate" if first else "recorded")
            successor.recheck()
            assert successor.review() == Eligibility(True, first, True)
            balance = successor.balance(USE)
            assert (balance.december, balance.held, balance.remaining) == (260, 0, 500)
