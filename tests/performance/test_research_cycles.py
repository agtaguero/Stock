import pytest

from .research_cycles import summarize


def sample():
    counts = dict(reports=2, settled=2, released=1, ticks=12, paidFen=240, restarts=1)
    return [
        dict(ms=212, phase="start", rounds=1),
        dict(
            phase="idle",
            plan=1,
            scenario="limited",
            paid=True,
            cycleMs=17033,
            ms=17245,
            processes=7,
            pssKiB=500000,
            threads=75,
            descriptors=295,
            **counts,
        ),
        dict(
            phase="verified", ms=17262, rounds=1, requests=3, reconciled=0, archiveMs=12, **counts
        ),
        dict(phase="closed", rounds=1, ms=17555),
    ]


def test_archive_and_shutdown_must_be_present():
    report = summarize(sample())
    assert report["paidFen"] == 240 and report["requests"] == 3
    assert report["counters"]["pssKiB"]["last_window_median"] == 500000
    with pytest.raises(ValueError):
        summarize(sample()[:-1])


@pytest.mark.parametrize(
    "row,patch",
    [
        (1, {"plan": 2}),
        (1, {"ticks": 0}),
        (1, {"paidFen": 360}),
        (1, {"scenario": "normal"}),
        (2, {"requests": 2}),
        (2, {"restarts": 0}),
        (2, {"ms": 0}),
        (3, {"phase": "broken"}),
    ],
)
def test_drop_duplicates_and_inconsistent_records(row, patch):
    rows = sample()
    rows[row].update(patch)
    with pytest.raises(ValueError):
        summarize(rows)
