import json
from dataclasses import replace

import pytest

from packages.contracts.research import ResearchCharge
from services.research.p2_usage import Task, summarize
from tests.performance.p2_usage import MONTH, PLAN, SENT, TARGET, TASKS, render


def charge(i=0, **changes):
    task = TASKS[i]
    return ResearchCharge(
        request=task.receipt,
        job=task.job,
        plan=PLAN,
        month=MONTH,
        stage="settled",
        reservedFen=0,
        actualFen=0,
        updated=SENT,
    ).model_copy(update=changes)


def test_reopens_replays_and_recomputes_both_projections():
    raw = render()
    assert raw == TARGET.read_text()
    report = json.loads(raw)
    before, after = report["before"], report["after"]
    counts = dict(subscription=2, metered=2, failed=3, cancelled=2, waiting=3)
    assert before["counts"] == after["counts"] == counts
    assert before["avoidedFen"] == after["avoidedFen"] == 180
    assert before["failedFen"] == 25 and before["finalFen"] is None
    assert before["heldFen"] == before["nextMonthHeldFen"] == 100
    assert before["remainingFen"] == 65 and before["settledFen"] == 235
    assert after["heldFen"] == after["nextMonthHeldFen"] == 0 and after["remainingFen"] == 90
    assert after["failedFen"] == 100 and after["settledFen"] == after["finalFen"] == 310
    assert after["assigned"] == sum(counts.values()) == 12
    assert after["attempts"] == report["duplicates"] == 7
    assert report["replayWrites"] == report["externalRequests"] == report["realSpentFen"] == 0
    assert report["allocationChanges"] == report["portfolioEntries"] == 0
    assert not report["localFallback"]
    assert all(row["avoidedFen"] is None for row in after["rows"][2:])
    assert all(row["actualFen"] is None and row["stage"] == "not_sent" for row in after["rows"][7:])
    estimates = report["estimates"]
    assert sum(r["count"] for r in estimates["roles"]) == estimates["tasks"] == 2460
    assert [r["selected"] for r in estimates["batches"]] == [0, 480, 762, 1131, 1749]
    assert [r["estimatedFen"] for r in estimates["batches"]] == [28949, 15346, 10905, 8425, 7345]
    assert [estimates[k]["estimatedFen"] for k in ("half", "metered", "unquoted")] == [
        18687,
        90470,
        None,
    ]


def test_unknown_price_and_duplicate_usage_never_invent_savings():
    set1 = (replace(TASKS[0], reference_fen=None), TASKS[1])
    rows = [charge(0), charge(1)]
    result = summarize(MONTH, PLAN, set1, rows + rows)
    assert result["attempts"] == 2 and result["avoidedFen"] is None
    assert result["rows"][1]["avoidedFen"] == 80
    assert result == summarize(MONTH, PLAN, set1, list(reversed(rows)))
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, set1, rows + [charge(actualFen=3)])
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, set1, rows[:1])
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, set1[:1], rows)
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, set1 + set1, rows)


def test_failed_package_and_unsent_no_credit():
    result = summarize(MONTH, PLAN, TASKS[5:6] + TASKS[7:], [charge(5)])
    assert result["attempts"] == 1 and result["avoidedFen"] == 0
    result = summarize(MONTH, PLAN, TASKS[2:3], [charge(2, reservedFen=100, actualFen=137)])
    assert result["settledFen"] == 137 and result["excessFen"] == 37
    result = summarize(
        MONTH, PLAN, TASKS[4:5], [charge(4, reservedFen=100, actualFen=None, stage="sent")]
    )
    assert result["finalFen"] is None and result["heldFen"] == 100 and result["unresolved"] == 1


@pytest.mark.parametrize(
    "fields",
    [
        dict(plan=26),
        dict(month="2027-01"),
        dict(stage="reserved", actualFen=None),
        dict(stage="unknown", actualFen=None),
        dict(job="other"),
        dict(actualFen=1),
        dict(actualFen=-1),
        dict(actualFen=True),
        dict(reservedFen=1),
        dict(request="other"),
        dict(actualFen=None),
        dict(actualFen=2**53),
    ],
)
def test_never_substitute_a_different_or_unverified_receipt(fields):
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, TASKS[:1], [charge(**fields)])


def test_reject_fake_credit_wrong_attempt_or_wrong_scope():
    for fields in (
        dict(channel="cash"),
        dict(reference_fen=-1),
        dict(reference_fen=True),
        dict(outcome="waiting"),
        dict(receipt=None),
        dict(service="qwen"),
    ):
        with pytest.raises(ValueError):
            replace(TASKS[0], **fields)
    for month, plan in (("2026-13", 1), (MONTH, False)):
        with pytest.raises(ValueError):
            summarize(month, plan, TASKS[7:], [])
    with pytest.raises(ValueError):
        Task("x", "openai", "subscription", "cancelled", 100, "fake")
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, TASKS[2:3], [charge(2)])
    with pytest.raises(ValueError):
        summarize(MONTH, PLAN, (TASKS[0], replace(TASKS[1], receipt=TASKS[0].receipt)), [charge(0)])
    with pytest.raises(ValueError):
        summarize(
            MONTH,
            PLAN,
            tuple(replace(t, reference_fen=2**52) for t in TASKS[:2]),
            [charge(0), charge(1)],
        )
