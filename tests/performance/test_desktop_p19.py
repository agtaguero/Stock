"""Check the two real profiles' timings without accepting any identifying details."""

from copy import deepcopy

import pytest

from .desktop_p19 import ORDER, ROOT, checked, interrupted, read, replay


def test_interrupted_modal_never_counts_as_a_completed_run():
    rows = read(ROOT / "p19-desktop-interrupted.jsonl")
    result = interrupted(rows)
    assert not result["completed"]
    assert result["summary"]["switch.next_ms"]["valid"] == 100
    with pytest.raises(ValueError):
        checked(rows)
    with pytest.raises(ValueError):
        interrupted(rows[:-1])
    with pytest.raises(ValueError):
        interrupted([*rows[:-1], rows[-1] | {"profile": "private"}])


def test_recompute_both_editions():
    pair = replay()
    assert tuple(pair) == ORDER
    for result in pair.values():
        assert result["completed"] and not result["insufficient_samples"]
        for key in ("launch", "restart_to_tick"):
            assert result["summary"][key]["attempts"] == 20
        for key in ("load", "search", "drag", "switch"):
            assert result["summary"][key + ".next_ms"]["attempts"] == 100


def test_reject_private_fields_reorder_incomplete_or_changed_comparison():
    original = read(ROOT / "p18-initial-desktop.jsonl")
    for change in (
        lambda rows: rows.pop(-1),
        lambda rows: rows.pop(99),
        lambda rows: rows[12].update(profile="private"),
        lambda rows: rows[31].update(status="timeout"),
        lambda rows: rows[44].update(ready_ms=True),
        lambda rows: rows[75].update(next_ms=-1),
        lambda rows: rows[-3].update(iterations=20),
        lambda rows: rows[-2]["intervals_ms"].append([1200, "private"]),
        lambda rows: rows[-1].update(timed_launch=False),
    ):
        candidate = deepcopy(original)
        change(candidate)
        with pytest.raises(ValueError):
            checked(candidate)
