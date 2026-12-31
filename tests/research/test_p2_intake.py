from collections import Counter
from dataclasses import replace

import pytest
from pydantic import ValidationError

from services.market.fixture import MAIN, past_days, visible
from services.research.demo_intake import archive


def _previous(t):
    h, m, s = map(int, t.split(":"))
    minutes, ss = divmod(h * 3600 + m * 60 + s - 1, 60)
    return f"{minutes // 60:02}:{minutes % 60:02}:{ss:02}"


def test_every_arrival_and_decision_has_a_lower_bound():
    a = archive()
    for n in a.notes:
        assert n.key not in {q.key for q in a.read(_previous(n.received)).notes}
        raw = next(q for q in a.read(n.received).notes if q.key == n.key)
        assert raw.original == n.original
        d = n.decision
        assert d
        if n.received != d.at:
            assert raw.decision is None
            before = a.read(_previous(d.at))
            assert next(q for q in before.notes if q.key == n.key).decision is None
            assert d.topic not in {t.key for t in before.tasks}
        assert n in a.read(d.at).notes
    assert not a.read("09:30:00").notes
    assert len(a.read("09:30:00").tasks) == 6
    for t in a.tasks:
        if t.kind != "morning":
            assert t not in a.read(_previous(t.at)).tasks
            assert t in a.read(t.at).tasks
    reverse = replace(a, notes=a.notes[::-1], tasks=a.tasks[::-1])
    for at in ["09:30:00", "10:33:01", "13:08:08", "17:20:00"]:
        assert reverse.read(at) == a.read(at)


def test_no_retrospective_assignment_or_duplicate_wake():
    a = archive()
    early = a.read("10:33:01")
    assert Counter(n.decision.action if n.decision else "-" for n in early.notes) == {
        "join": 4,
        "hold": 2,
        "open": 2,
        "-": 1,
    }
    assert early.notes[-1].company == "澄远动力"
    assert len(early.tasks) == 8
    later = a.read("17:20:00")
    assert Counter(n.decision.action for n in later.notes if n.decision) == {
        "open": 5,
        "join": 18,
        "hold": 8,
    }
    assert Counter(t.kind for t in later.tasks) == {"morning": 6, "open": 5, "wake": 1}
    assert len(later.tasks) == 12 and len(later.notes) == 31
    cy = [n for n in later.notes if n.decision and n.decision.topic == "CY"]
    assert [(n.received, n.source) for n in cy] == [
        ("10:33:01", "量价扫描"),
        ("10:34:08", "大单监控"),
        ("10:41:02", "涨幅榜"),
        ("11:02:01", "成交额榜"),
        ("13:25:33", "量价扫描"),
        ("14:02:01", "大单监控"),
        ("15:02:00", "收盘统计"),
    ]
    assert (
        cy[0].decision and cy[0].decision.checks and "因果关系待证" in cy[0].decision.checks.sources
    )
    assert sum(n.decision.estimateFen for n in cy if n.decision) == 300
    assert "远舟医药" not in a.read("13:08:08").model_dump_json()
    old = a.read("13:08:09").tasks[-1]
    assert old.kind == "wake" and old.previous and old.previous.startswith("11 月 18 日")
    assert [n.key for n in later.notes if n.decision and n.decision.topic == old.key] == [
        old.trigger
    ]
    assert early == a.read("10:33:01")


def test_anchors_match_published_demo_tape():
    notes = {n.key: n for n in archive().notes}
    prior, _ = visible(MAIN, 13 * 3600 + 25 * 60 + 31)
    current, _ = visible(MAIN, 13 * 3600 + 25 * 60 + 32)
    assert max(b.high for b in prior) < 3582 == max(b.high for b in current)
    assert notes["L22"].happened == "13:25:32" and "35.82" in notes["L22"].original
    close, _ = visible(MAIN, 15 * 3600)
    assert f"{sum(b.shares for b in close) // 100:,} 手" in notes["L31"].original
    assert f"{sum(b.shares for b in past_days(MAIN)[-20:]) / 2000:,.1f} 手" in notes["L31"].original


def test_corrupt_ledger_rejected():
    a = archive()
    first = a.notes[0]
    assert first.decision
    for bad in (
        first.model_copy(update={"received": "09:30:00"}),
        first.model_copy(update={"decision": first.decision.model_copy(update={"topic": "HC"})}),
        first.model_copy(
            update={"decision": first.decision.model_copy(update={"estimateFen": 50})}
        ),
    ):
        with pytest.raises(ValueError):
            replace(a, notes=(bad, *a.notes[1:]))
    with pytest.raises(ValueError):
        replace(a, notes=a.notes + (first,))
    with pytest.raises(ValueError):
        replace(a, tasks=tuple(t for t in a.tasks if t.kind != "wake"))
    with pytest.raises(ValueError):
        replace(a, notes=tuple(n for n in a.notes if n.key != "L09"))
    with pytest.raises(ValidationError):
        first.original = "改写"
    snapshot = a.read("17:20:00")
    snapshot.notes.clear()
    assert len(a.read("17:20:00").notes) == 31
