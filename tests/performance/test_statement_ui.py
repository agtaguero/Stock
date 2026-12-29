import pytest

from .statement_ui import TARGETS, analyze


def captures(trial=False, step=3000):
    jobs, every = (4, 2) if trial else (240, 10)
    rows = [dict(kind="setup", jobs=jobs, every=every, step=step, bytes=350376)]

    def sample(kind, i, start):
        rows.append(
            dict(
                kind=kind,
                index=i,
                at=start,
                cost=7,
                pssKiB=15000 + i,
                rendererKiB=9000 + i,
                heapKiB=5000 + i,
                processes=6,
                threads=49,
                descriptors=152,
            )
        )

    sample("before", 0, 0)
    for i in range(1, jobs + 1):
        begin = i * max(step, 800)
        watch = i % every == 0
        extra = 10 if watch else 0
        if watch:
            sample("visible", i, begin + 500)
        rows.append(
            dict(
                kind="pair",
                index=i,
                target=TARGETS[(i - 1) % 4],
                at=begin,
                first=120,
                second=110,
                displayed=500,
                clear=60,
                observer=extra,
                total=560 + extra,
            )
        )
        if watch:
            sample("cleared", i, begin + 580)
    end = jobs * max(step, 800) + 590
    for delay in (1, 3) if trial else (1, 5, 15, 30, 60):
        sample("rest", delay, end + delay * 1000)
    rows.append(
        dict(
            kind="complete",
            jobs=jobs,
            closedAt=end,
            visibleChecks=jobs,
            editions=0,
            rowsPerPair=4000,
        )
    )
    return rows


@pytest.mark.parametrize("step", [0, 3000])
def test_ui_separates_deliberate_gaps_and_sampling_cost(step):
    assert not analyze(captures(True, step))["completed"]
    result = analyze(captures(step=step))
    assert result["completed"] and result["pairs"] == 240
    assert result["samples"] == 54
    assert result["active_ms"]["max"] == 560
    assert result["time_ms"]["total"]["p95"] == 570
    assert result["spacing_ms"]["median"] == max(step, 800)
    assert result["points"]["rest_60"]["rendererKiB"] == 9060
    assert result["peaks"]["visible"]["pssKiB"] == 15240
    assert result["sampling_ms"] == 378


@pytest.mark.parametrize(
    ("kind", "patch"),
    [
        ("pair", {"target": True}),
        ("pair", {"first": 450}),
        ("pair", {"total": 561}),
        ("pair", {"at": 4000}),
        ("visible", {"cost": 19}),
        ("cleared", {"at": 0}),
        ("rest", {"at": 1}),
        ("before", {"pssKiB": 100}),
        ("complete", {"editions": 1}),
        ("complete", {"visibleChecks": 239}),
        ("complete", {"closedAt": 123456789}),
    ],
)
def test_timing_and_document_integrity(kind, patch):
    rows = captures()
    next(r for r in rows if r["kind"] == kind).update(patch)
    with pytest.raises(ValueError):
        analyze(rows)


def test_missing_trailing_and_reordered_rows_fail():
    rows = captures()
    for changed in (
        rows[:-1],
        rows + rows[-1:],
        rows[:3] + rows[4:],
        rows[:2] + rows[3:4] + rows[2:3] + rows[4:],
    ):
        with pytest.raises(ValueError):
            analyze(changed)
