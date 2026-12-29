"""Fabricated clocks for the validator only. No fabricated run should be published."""

from itertools import accumulate

import pytest

from .http_mix import Record
from .summary import continuous


def session(mode="display", count=62, gap=1_000_000):
    live = mode == "display"
    start = 18128 if live else 28200 - count
    size = dict(processes=7, pssKiB=230000, threads=73, descriptors=301)
    rows: list[Record] = [
        dict(kind="start", mode=mode, start=start, count=count, quotes=13, indices=3, **size)
    ]
    fields = dict(ready_ms=20, next_ms=34) if live else dict(quotes=13, indices=3, discoveries=1)
    intervals = [gap] * (count - 1)
    intervals[0] += 70_000
    intervals[1] -= 70_000
    for i, elapsed in enumerate(accumulate(intervals, initial=0), 1):
        row = dict(
            kind="tick",
            sequence=start + i,
            elapsed_us=elapsed,
            gap_us=intervals[i - 2] if i > 1 else None,
            **fields,
        )
        rows.append(row)
        if i % 60 == 0 and i < count:
            rows.append(dict(kind="sample", sequence=start + i, **size))
    rows.append(dict(kind="end", sequence=start + count, subscriptions=0, **size))
    return rows


@pytest.mark.parametrize(
    ("mode", "ticks", "samples"), [("display", 10072, 167), ("bridge", 28200, 469)]
)
def test_complete_day_keeps_largest_excursion_despite_zero_end_drift(mode, ticks, samples):
    r = continuous(session(mode, ticks))
    assert r["completed"] and r["ticks"] == ticks and r["last_sequence"] == 28200
    assert r["checkpoints"] == samples and r["gap"]["n"] == ticks - 1
    assert r["drift_ms"] == 0 and r["peak_abs_drift_ms"] == 70
    assert r["peak_sequence"] == r["first_sequence"] + 1
    if mode == "display":
        assert r["next"]["p95_ms"] == 34 and r["ready"]["n"] == ticks
    else:
        assert r["changes"] == dict(quotes=13 * ticks, indices=3 * ticks, discoveries=ticks)


def test_short_or_accelerated_run_does_not_pass():
    assert not continuous(session("bridge", 60))["completed"]
    assert not continuous(session())["completed"]
    assert not continuous(session("display", 10072, 500_000))["completed"]


@pytest.mark.parametrize(
    ("index", "key", "value"),
    [
        (0, "start", 0),
        (0, "count", 61),
        (0, "quotes", True),
        (0, "mode", "other"),
        (1, "gap_us", 0),
        (1, "elapsed_us", 10),
        (2, "elapsed_us", 300),
        (2, "gap_us", 200),
        (2, "next_ms", 19),
        (2, "ready_ms", -1),
        (2, "sequence", 18129),
        (2, "sequence", 18131),
        (61, "sequence", 18189),
        (61, "threads", 0),
        (-1, "subscriptions", 1),
        (-1, "sequence", 100),
    ],
)
def test_corrupted_display_record(index, key, value):
    rows = session()
    rows[index][key] = value
    with pytest.raises(ValueError):
        continuous(rows)


def test_missing_and_duplicate_records_are_detected():
    rows = session()
    for broken in [
        rows[:-1],
        rows[1:],
        rows[:61] + rows[62:],
        rows[:62] + rows[61:],
        rows[:-1] + rows[-2:],
    ]:
        with pytest.raises(ValueError):
            continuous(broken)


@pytest.mark.parametrize(("key", "value"), [("indices", 4), ("quotes", 14), ("discoveries", -1)])
def test_corrupted_change_count(key, value):
    rows = session("bridge")
    rows[1][key] = value
    with pytest.raises(ValueError):
        continuous(rows)


@pytest.mark.parametrize("error", ["EACCES", "EPERM"])
def test_permission_denied_during_smoke_keeps_timing_without_partial_totals(error):
    rows = session()
    rows[61] = dict(kind="sample", sequence=18188, resource_error=error)
    report = continuous(rows)
    assert not report["completed"] and report["denied_checkpoints"] == 1
    assert report["resources"] == {} and report["ticks"] == 62
    rows[0]["threads"] = 0
    with pytest.raises(ValueError):
        continuous(rows)


@pytest.mark.parametrize(
    ("count", "details"),
    [
        (62, dict(resource_error="EACCES", threads=55)),
        (62, dict(resource_error="EIO")),
        (10072, dict(resource_error="EPERM")),
    ],
)
def test_do_not_accept_unexpected_errors_partial_totals_or_missing_full_checkpoints(count, details):
    rows = session(count=count)
    rows[61] = dict(kind="sample", sequence=18188, **details)
    with pytest.raises(ValueError, match="process measurements"):
        continuous(rows)
