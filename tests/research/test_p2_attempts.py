import json
from dataclasses import replace
from itertools import permutations
from typing import Any

import pytest

from packages.contracts.research import ResearchCharge
from services.research.p2_attempts import Assignment, project
from tests.performance.p2_attempts import DEC, DS, ROOT, SUB, generate


def charge(**changes: Any) -> ResearchCharge:
    item = ResearchCharge(
        request="R1",
        job="A",
        plan=2,
        month="2026-12",
        stage="settled",
        reservedFen=100,
        actualFen=75,
        updated=DEC,
    )
    return item.model_copy(update=changes)


def read(*ledger, assignments=None, earlier=False, plan=2):
    return project(
        plan, [TASK] if assignments is None else assignments, ledger, include_older=earlier
    )


TASK = Assignment("A", DS, "done", 1, "R1", ("R1",))


def test_rebuild_scheduler_checks_and_both_receipt_projections():
    files = generate()
    for name, doc in files.items():
        assert (ROOT / name).read_bytes() == doc.encode()
    body = json.loads(files["attempts.json"])
    assert len(body["local"]) == 24
    cases = {case: data["expected"] for case, data in body["local"].items()}
    for case in ("limited", "startup", "restart"):
        t = cases[case]
        assert t["attempts"] == 3 and t["released"] == 1 and t["dispatched"] == 2
        assert t["finalFen"] == 240 and t["pending"] == 0 and len(t["jobs"]) == 2
    assert cases["blocked-start"]["attempts"] == 0 and cases["queued"]["attempts"] == 0
    assert cases["two-plans"]["olderHeldFen"] == cases["two-plans"]["heldFen"] == 200
    assert cases["cancelled"]["finalFen"] is None and cases["after-late"]["finalFen"] == 120
    assert cases["after-late"]["jobs"][0]["stage"] == "cancelled"
    assert cases["after-late"]["months"][0]["month"] == "2026-12"
    assert cases["recovered"]["jobs"][0]["stage"] == "recovered"
    assert cases["mismatch"]["jobs"][0]["stage"] == "rejected"
    assert cases["mismatch"]["finalFen"] == 120
    assert cases["sent"]["pending"] == 1 and cases["sent"]["heldFen"] == 0
    assert cases["sent"]["finalFen"] is None
    before, after = (body["cloud"][key] for key in ("before", "after"))
    assert before["finalFen"] is None and before["heldFen"] == 100 and before["pending"] == 2
    assert before["settledFen"] == 292 and before["releasedFen"] == 260
    assert after["finalFen"] == 367 and not after["pending"]
    assert after["dispatched"] == 8 and after["released"] == 3 and after["attempts"] == 11
    assert [m["finalFen"] for m in after["months"]] == [285, 82]
    assert len(before["jobs"]) == 8
    assert [j["stage"] for j in before["jobs"]] == [j["stage"] for j in after["jobs"]]
    assert after["jobs"][2]["settledFen"] == 120 and after["jobs"][3]["settledFen"] == 90


def test_replay_and_permutation_cannot_hide_excess_or_reclassify_a_zero_fee_call():
    job = replace(TASK, order=("R0", "R1"), attempts=2)
    over = charge(request="R0", actualFen=125)
    free = charge(actualFen=0, month="2027-01")
    prev = charge(request="X", plan=1, stage="unknown", actualFen=None)
    report = read(over, free, prev, assignments=[job], earlier=True)
    for rows in permutations([over, free, prev]):
        assert read(*rows, *rows, assignments=[job], earlier=True) == report
    assert report["excessFen"] == 25 and report["finalFen"] == 125
    assert report["olderHeldFen"] == 100 and report["olderPending"] == 1
    assert report["jobs"][0]["route"] == DS and report["months"][1]["finalFen"] == 0


@pytest.mark.parametrize(
    "changes",
    [
        dict(plan=1),
        dict(plan=3),
        dict(plan=True),
        dict(plan=0),
        dict(job="unowned"),
        dict(request="R0"),
        dict(request=""),
        dict(stage="invented"),
        dict(stage="sent"),
        dict(actualFen=None),
        dict(month="2026-00"),
        dict(month="2026-13"),
        dict(month="2026-1"),
        dict(month="２０２６-12"),
        dict(month="2026-12\n"),
        dict(actualFen=-1),
        dict(actualFen=True),
        dict(actualFen=2**53),
        dict(actualFen=2.1),
        dict(reservedFen=0),
        dict(reservedFen=-3),
        dict(reservedFen=False),
    ],
)
def test_reject_malformed_or_absent_charge(changes):
    with pytest.raises(ValueError):
        read(charge(**changes), earlier=True)


@pytest.mark.parametrize(
    "task",
    [
        replace(TASK, job=""),
        replace(TASK, route="unknown"),
        replace(TASK, stage="invisible"),
        replace(TASK, route=SUB),
        replace(TASK, order=None),
        replace(TASK, attempts=True),
        replace(TASK, order=("R1", "R1")),
        replace(TASK, order=("R2",)),
        replace(TASK, attempts=2),
        replace(TASK, request=None),
        replace(TASK, request="R2"),
    ],
)
def test_reject_inconsistent_task(task):
    with pytest.raises(ValueError):
        read(charge(), assignments=[task])


def test_reject_duplicate_job_missing_bill_conflicting_snapshots_and_bad_scope():
    for args, options in [
        ([], {}),
        ([charge()], dict(plan=True)),
        ([charge()], dict(plan=0)),
        ([charge()], dict(assignments=[TASK, TASK])),
        ([charge()], dict(assignments=[])),
        ([charge(), charge(actualFen=76)], {}),
        ([charge(), charge(updated=DEC + "x")], {}),
        ([charge(), charge(plan=1, request="R2", stage="unknown", actualFen=None)], {}),
        (
            [charge(), charge(plan=3, request="R2", stage="unknown", actualFen=None)],
            dict(earlier=True),
        ),
    ]:
        with pytest.raises(ValueError):
            read(*args, **options)


@pytest.mark.parametrize(
    "first",
    [
        charge(stage="reserved", actualFen=None),
        charge(stage="unknown", actualFen=None),
        charge(stage="sent", actualFen=None),
        charge(month="2027-01"),
        charge(actualFen=2**53 - 1),
        charge(stage="released", reservedFen=2**53 - 1, actualFen=None),
    ],
)
def test_never_repeat_an_unresolved_call_roll_back_time_or_round_off_money(first):
    task = replace(TASK, attempts=2, order=("R1", "R2"), request="R2")
    second = charge(request="R2")
    if first.stage == "released":
        task = replace(task, stage="waiting")
        second = charge(request="R2", stage="released", actualFen=None)
    with pytest.raises(ValueError):
        read(first, second, assignments=[task])


def test_local_prior_attempt_must_have_been_released():
    local = Assignment("A", "fixture", "cancelled", 2, "R2")
    with pytest.raises(ValueError):
        read(charge(), charge(request="R2"), assignments=[local])
    with pytest.raises(ValueError):
        read(charge(), assignments=[replace(local, request="R1", attempts=1, stage="unknown")])
    summary = read(
        charge(stage="released", actualFen=None), charge(request="R2"), assignments=[local]
    )
    assert summary["dispatched"] == 1 and summary["finalFen"] == 75
