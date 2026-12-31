from collections import Counter
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from random import Random

import pytest

from services.market.instruments import SHANGHAI
from services.research.demo_intake import archive
from services.research.sampling import GROUPS, Candidate, DrawRule

START = datetime(2026, 12, 1, 8, tzinfo=SHANGHAI)
END = datetime(2026, 12, 29, 16, 30, tzinfo=SHANGHAI)
PLAN = DrawRule(START, "unit", END)


def sample(i: int) -> Candidate:
    return Candidate(f"day-{i}", GROUPS[i % 4], START + timedelta(hours=i), END)


def test_frozen_projection_then_append_only_findings():
    a = archive()
    assert a.read("16:29:59").audit is None
    draw = a.read("16:30:00").audit
    assert draw and not draw.reported and all(r.finding is None for r in draw.selected)
    assert "独立批号" not in draw.model_dump_json()
    assert draw == a.read("16:44:59").audit
    results = a.read("16:45:00").audit
    assert results and results.reported == "16:45:00"
    assert [r.model_copy(update={"finding": None}) for r in results.selected] == draw.selected
    assert [r.key for r in results.selected] == [
        "H03",
        "H13",
        "H04",
        "H09",
        "H06",
        "H02",
        "H12",
        "H05",
        "H11",
        "H07",
    ]
    assert (
        sum(c.eligible for c in results.counts) == 14
        and sum(c.waiting for c in results.counts) == 10
    )
    assert Counter(r.finding.state for r in results.selected if r.finding) == {
        "missed": 2,
        "unknown": 2,
        "kept": 6,
    }
    assert {r.key for r in results.selected if r.finding and r.finding.state == "missed"} == {
        "H12",
        "H13",
    }
    assert all(r.observation.due <= END.date() for r in results.selected)
    assert not {n.key for n in a.notes}.intersection(r.key for r in results.selected)
    assert results == a.read("17:20:00").audit
    assert a.read("16:30:00").audit == draw
    assert all(
        set(r.finding.model_dump()) == {"state", "evidence", "nextStep"}
        for r in results.selected
        if r.finding
    )
    assert len(a.notes) == 31


@pytest.mark.parametrize("count", range(21))
def test_short_pools_and_exact_boundaries(count):
    pool = tuple(sample(i) for i in range(count))
    late = replace(sample(120), due=END + timedelta(microseconds=1))
    hidden = replace(sample(130), filed=late.due, due=late.due + timedelta(days=1))
    draw = PLAN.draw((*pool, late, hidden))
    assert sum(c.waiting for c in draw.counts) == 1
    assert sum(c.eligible for c in draw.counts) == count
    assert len(draw.selected) == len(set(draw.selected)) == min(count, 10)
    assert set(draw.selected) <= {r.key for r in pool}
    shuffled = list(pool)
    Random(111).shuffle(shuffled)
    assert draw == PLAN.draw((late, *shuffled))
    assert draw == replace(PLAN, cutoff=END.astimezone(UTC), frozen=START.astimezone(UTC)).draw(
        (late, *pool)
    )
    assert draw.selected == PLAN.draw(pool).selected


def test_small_strata_survive_and_unused_slots_redistribute():
    pool = tuple(sample(4 * i) for i in range(50)) + (sample(1), sample(2), sample(3))
    draws = {replace(PLAN, seed=str(i)).draw(pool).selected for i in range(64)}
    assert len(draws) == 64
    for chosen in draws:
        assert {"day-1", "day-2", "day-3"} <= set(chosen[:4])
        assert len(chosen) == 10
    # Reversing inputs or adding an immature observation cannot change a draw.
    assert PLAN.draw(pool).selected == PLAN.draw(pool[::-1]).selected


def test_no_duplicate_keys_bad_windows_or_post_hoc_freeze():
    with pytest.raises(ValueError):
        PLAN.draw((sample(1), sample(1)))
    with pytest.raises(ValueError):
        PLAN.draw((replace(sample(1), due=START),))
    with pytest.raises(ValueError):
        PLAN.draw((replace(sample(1), due=END.replace(tzinfo=None)),))
    for values in (
        {"frozen": START + timedelta(days=1)},
        {"cutoff": END + timedelta(days=3)},
        {"seed": " "},
        {"cutoff": START},
        {"frozen": START.replace(tzinfo=None)},
    ):
        with pytest.raises(ValueError):
            replace(PLAN, **values)
