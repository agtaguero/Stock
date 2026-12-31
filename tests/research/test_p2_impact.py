import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest

from services.research import p2_impact as impact
from services.research.p2_impact import (
    MARKS,
    Purpose,
    Snapshot,
    Trial,
    Version,
    estimate,
    realized,
    second_pass,
)
from tests.performance.p2_impact import OUTPUT, observe, report


def test_rebuild_result_and_preserve_both_failures():
    value = report()
    assert value == json.loads(OUTPUT.read_text(encoding="utf-8"))
    assert value["first"] == 12 and value["fixed"] == len(value["cases"]) == 14
    failed = [t for t in value["cases"] if not t["1.0"]["passed"]]
    assert failed[0]["1.0"]["reason"] == "division"
    assert failed[0]["1.1"]["reason"] == "halted"
    assert failed[1]["1.0"]["impact"] == 60
    assert value["rows"][4]["actual"] == 100
    assert value["means"] == dict(old=32, first=60, fixed=77, independent=79, replay=77, actual=82)
    assert [
        value["means"][k] - value["means"]["actual"]
        for k in ("old", "first", "fixed", "independent")
    ] == [-50, -22, -5, -3]
    assert value["accountWrites"] == value["outbound"] == 0
    assert value["stop"] == dict(queued=38, complete=37, refused=2, cancelled=1, stopped=1)


def test_future_execution_facts_do_not_affect_the_estimate():
    for mark in MARKS:
        reversed_fill = replace(mark, fill_fen=2 * mark.arrival_fen - mark.fill_fen)
        assert realized(reversed_fill) == -realized(mark)
        assert observe(mark)["fixed"] == observe(reversed_fill)["fixed"]
        assert observe(mark)["independent"] == observe(reversed_fill)["independent"]
        assert abs(observe(mark)["fixed"] - realized(mark)) <= 20
    for row in [
        replace(MARKS[0], side=True),
        replace(MARKS[1], arrival_fen=0),
        replace(MARKS[2], arrival_fen=99),
    ]:
        with pytest.raises(ValueError):
            realized(row)


@pytest.mark.parametrize(
    "field,bad",
    [
        ("size", True),
        ("size", 10000001),
        ("minute_volume", 10**9 + 1),
        ("minute_volume", 1.0),
        ("half_spread", 501),
        ("halted", 1),
        ("at_limit", 0),
        ("small", None),
    ],
)
def test_malformed_input_keeps_no_estimate(field, bad):
    row = replace(MARKS[1].view, **{field: bad})
    assert estimate(Version.FIXED, row).reason == "invalid"
    assert estimate(Version.FIRST, row).impact is None


def test_ceiling_exact_at_limits_and_early_stop():
    assert estimate(Version.FIXED, Snapshot(2000, 10000)).impact == 100
    assert estimate(Version.FIXED, Snapshot(2001, 10000)).impact is None
    assert estimate(Version.FIXED, Snapshot(999, 10000, small=True)).impact == 94
    assert estimate(Version.FIXED, Snapshot(1001, 10000, small=True)).impact == 95
    for view in [
        Snapshot(1, 0),
        Snapshot(1, 100, halted=True),
        Snapshot(100, 100),
        Snapshot(1, 100, at_limit=True),
    ]:
        with pytest.raises(ValueError):
            second_pass(view)


@pytest.mark.parametrize(
    "purpose", ["account", "write", "export", "cloud", "research", None, False]
)
def test_gate_only_accepts_validated_versions_and_bound_purposes(purpose):
    q = Trial()
    assert not q.prepare(Version.FIXED, purpose, 0)
    assert not q.prepare(Version.FIRST, Purpose.RESEARCH, 0)
    for index in (True, -1, 6):
        assert not q.prepare(Version.FIXED, Purpose.WHAT_IF, index)
    assert all(event == "refused" for event, _ in q.ledger)


def test_bad_second_review_fails_closed(monkeypatch):
    monkeypatch.setattr(impact, "second_pass", lambda x: 0)
    assert not Trial().prepare(Version.FIXED, Purpose.RESEARCH, 0)


def test_bound_single_use_cancellation_and_concurrent_claim():
    q = Trial()
    ticket = q.prepare(Version.FIXED, Purpose.RESEARCH, 0)
    assert ticket
    assert not Trial().commit(ticket)
    assert not q.commit(replace(ticket, sample=1))
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(q.commit, [ticket] * 12))
    assert [x.impact for x in results if x] == [40]
    pending = q.prepare(Version.FIXED, Purpose.WHAT_IF, 4)
    q.stop()
    before = q.ledger
    q.stop()
    assert q.ledger == before
    assert pending and not q.commit(pending)
    assert not q.prepare(Version.FIXED, Purpose.RESEARCH, 0)


def test_bounded_fixture():
    q = Trial()
    for _ in range(64):
        assert q.prepare(Version.FIXED, Purpose.WHAT_IF, 1)
    assert not q.prepare(Version.FIXED, Purpose.RESEARCH, 1)
    q.stop()
    assert len([1 for event, _ in q.ledger if event == "cancelled"]) == 64
