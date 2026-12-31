"""P2 case 2.3 uses fictional listings, not a current or historical constituent feed."""

import json
from dataclasses import asdict, replace
from datetime import UTC, datetime, timedelta
from fractions import Fraction
from random import Random

import pytest

from services.market.instruments import SHANGHAI
from services.market.sample_selection import ScoreRevision, select_as_of

CLOSE = datetime(2026, 2, 26, 15, tzinfo=SHANGHAI)
CUTOFF = CLOSE + timedelta(minutes=20)


def _row(i):
    return ScoreRevision(
        f"TEST{i:03d}",
        1,
        100 if i <= 50 else 99,
        CLOSE,
        CLOSE + timedelta(seconds=2),
        CLOSE + timedelta(seconds=5),
    )


def test_250_members_50_ties_40_candidates_before_aliases():
    rows = [_row(i) for i in range(1, 251)]
    expected = select_as_of(rows, as_of=CUTOFF, limit=40)
    assert [r.identity for r in expected.selected] == [f"TEST{i:03d}" for i in range(1, 41)]
    assert len(expected.benchmark) == 250
    assert set(dict(expected.benchmark).values()) == {Fraction(1, 250)}
    assert sum(w for _, w in expected.benchmark) == 1
    generator = Random(23)
    for cycle in range(10):
        generator.shuffle(rows)
        result = select_as_of(rows, as_of=CUTOFF.astimezone(UTC), limit=40)
        assert result == expected
        assert result.benchmark == expected.benchmark
        codes = generator.sample(range(100 * cycle, 100 * cycle + 100), 40)
        labels = {
            r.identity: f"N{code:04d}" for r, code in zip(result.selected, codes, strict=True)
        }
        blind = [asdict(r) for r in result.blind(labels)]
        assert blind == [{"label": f"N{code:04d}", "score": 100} for code in codes]
        assert "TEST" not in json.dumps(blind)


def test_cutoff_includes_boundary_skips_later_revision_and_keeps_removals():
    first, second = _row(1), _row(2)
    removal = replace(first, revision=2, score=None, available_at=CUTOFF)
    update = replace(second, revision=2, score=-5, available_at=CUTOFF)
    newer = replace(first, revision=3, score=101, available_at=CUTOFF + timedelta(seconds=1))
    rows = [newer, update, removal, second, first, first]
    earlier = select_as_of(rows, as_of=CUTOFF - timedelta(microseconds=1), limit=40)
    assert earlier.selected == (first, second)
    current = select_as_of(rows, as_of=CUTOFF, limit=40)
    assert current.selected == (update,)
    assert current.removed == (removal,)
    assert current.benchmark == (("TEST002", Fraction(1)),)
    assert select_as_of(rows, as_of=newer.available_at, limit=1).selected == (newer,)
    absent = select_as_of(rows, as_of=CLOSE, limit=1)
    assert absent.benchmark == absent.selected == ()


def test_conflicts_and_leaking_or_duplicate_aliases_are_rejected():
    a, b = _row(1), _row(2)
    for change in (
        {"score": 1},
        {"score": True},
        {"revision": False},
        {"identity": " "},
        {"received_at": CLOSE - timedelta(seconds=1)},
        {"received_at": CUTOFF},
        {"available_at": CUTOFF.replace(tzinfo=None)},
    ):
        with pytest.raises(ValueError):
            select_as_of([a, replace(a, **change)], as_of=CUTOFF, limit=1)
    selection = select_as_of(
        [a, b, replace(a, identity="N0999", score=None)], as_of=CUTOFF, limit=2
    )
    for labels in [
        {a.identity: "N0001"},
        {a.identity: "N0001", b.identity: "N0001"},
        {a.identity: a.identity, b.identity: "N0002"},
        {a.identity: "N0999", b.identity: "N0002"},
    ]:
        with pytest.raises(ValueError):
            selection.blind(labels)
