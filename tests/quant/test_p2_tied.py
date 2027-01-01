"""Registered exercise 2.3. Include the counterexamples, not just the passing case."""

from dataclasses import FrozenInstanceError
from fractions import Fraction

import pytest

from services.quant.p2_tied import Change, exercise, freeze
from tests.performance.p2_benchmark import render
from tests.performance.p2_tied import FILE, digest, example


def test_compare_every_member_against_d_without_assuming_the_answer_from_the_ui():
    rows = digest()
    assert FILE.read_text(encoding="utf-8") == render(rows)
    assert FILE.with_suffix(".csv").read_text(encoding="utf-8") == example()
    assert [(r["file"]["different"], r["aliases"]["different"]) for r in rows] == [(32, 96)] * 3
    assert [(r["file"]["low"], r["file"]["high"]) for r in rows] == [(5, 10), (4, 9), (5, 10)]
    assert [(r["aliases"]["low"], r["aliases"]["high"]) for r in rows] == [(5, 10), (5, 9), (5, 11)]
    assert [(r["tied"], r["slots"], r["sum"], r["above"]) for r in rows] == [
        (50, 40, 4000, 0),
        (48, 39, 4001, 1),
        (49, 38, 4003, 2),
    ]


@pytest.mark.parametrize("trial", [0, 8, 31])
def test_exited_duplicate_delayed_and_reinstated_are_never_treated_as_new_names(trial):
    a, b, c = (freeze(i, trial) for i in range(3))
    original = tuple(f"TEST{i:03d}" for i in range(1, 41))
    assert a.names == original
    assert b.names == ("TEST240", *original[1:6], *original[7:], "TEST041")
    assert c.names == ("TEST001", "TEST250", *original[1:6], *original[7:])
    assert b.local.ranking[-1].identity == "TEST007"
    assert b.local.ranking[-1].score == 98
    assert [r.identity for r in b.local.removed] == ["TEST001"]
    assert not a.local.removed and not c.local.removed
    assert "TEST001" not in dict(b.local.benchmark)
    assert dict(b.local.benchmark)["TEST007"] == Fraction(1, 249)
    assert dict(c.local.benchmark)["TEST240"] == Fraction(1, 250)
    assert a.local.selected[0].revision == 1 and c.local.selected[0].revision == 3
    with pytest.raises(FrozenInstanceError):
        a.file_order = ()  # pyright: ignore[reportAttributeAccessIssue]
    assert freeze(0, trial).names == original


def test_order_only_is_not_a_replacement():
    assert Change.between(("a", "b"), ("b", "a")) == Change(0, True)
    assert Change.between(("a", "b"), ("a", "c")) == Change(1, False)
    assert Change.between(("a", "b"), ("a", "b")) == Change(0, False)


@pytest.mark.parametrize("field", range(3))
@pytest.mark.parametrize("bad", [False, True, 0.0, -1, "0", None, 32])
def test_invalid_number_cannot_reuse_an_already_cached_slot(field, bad):
    args = [0, 0, 0]
    exercise(*args)
    args[field] = bad
    with pytest.raises(ValueError):
        exercise(*args)
