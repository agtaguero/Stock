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
    assert report["scenarios"] == {"limited": dict(rounds=1, median_ms=17033, p95_ms=17033)}
    assert report["pss_blocks"] == [dict(first_plan=1, last_plan=1, median_pss_kib=500000)]
    with pytest.raises(ValueError):
        summarize(sample()[:-1])


@pytest.mark.parametrize(
    "row,patch",
    [
        (1, {"plan": 2}),
        (1, {"ticks": 0}),
        (1, {"ticks": 52}),
        (1, {"cycleMs": 17050}),
        (1, {"cycleMs": 0.5}),
        (2, {"archiveMs": 300}),
        (2, {"archiveMs": -3}),
        (2, {"ms": float("inf")}),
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


def test_report_keeps_partial_last_block_and_separates_timings():
    rows = [dict(ms=0, phase="start", rounds=31)]
    sequence = [
        ("limited", 2, 2, 1),
        ("normal", 2, 2, 0),
        ("unknown", 2, 2, 0),
        ("partial", 0, 1, 0),
        ("startup", 2, 2, 1),
        ("mismatch", 0, 1, 0),
    ]
    paid = {1: 240, 8: 240, 15: 240, 22: 120, 29: 240}
    reports = settled = released = 0
    for plan, (name, new_reports, new_settled, new_released) in enumerate(
        (sequence * 6)[:31], start=1
    ):
        reports += new_reports
        settled += new_settled
        released += new_released
        rows.append(
            dict(
                phase="idle",
                plan=plan,
                scenario=name,
                paid=plan in paid,
                paidFen=sum(amount for i, amount in paid.items() if i <= plan),
                ms=20000 * plan,
                cycleMs=10000 + plan,
                processes=7,
                pssKiB=100000 + plan,
                threads=74,
                descriptors=297,
                reports=reports,
                settled=settled,
                released=released,
                ticks=plan * 10,
                restarts=1 if plan < 25 else 2,
            )
        )
    rows.append(
        dict(
            phase="verified",
            rounds=31,
            reports=42,
            requests=63,
            reconciled=10,
            released=11,
            settled=52,
            paidFen=1080,
            ticks=310,
            restarts=2,
            ms=621000,
            archiveMs=850,
        )
    )
    rows.append(dict(phase="closed", rounds=31, ms=621700))
    report = summarize(rows)
    assert report["pss_blocks"] == [
        dict(first_plan=1, last_plan=30, median_pss_kib=100015.5),
        dict(first_plan=31, last_plan=31, median_pss_kib=100031),
    ]
    assert report["scenarios"]["limited"] == dict(rounds=6, median_ms=10016, p95_ms=10031)
    assert report["scenarios"]["normal"] == dict(rounds=5, median_ms=10014, p95_ms=10026)
