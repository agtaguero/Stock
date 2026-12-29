from copy import deepcopy

import pytest

from .summary import MINIMUM, desktop, soak


def desktop_sample():
    rows = []
    for name, count in MINIMUM.items():
        rows.extend(
            {"name": name, "status": "ok", "ms": 21, "ready_ms": 9, "next_ms": 26}
            for _ in range(count)
        )
    rows.append({"name": "animation", "kind": "switch", "intervals_ms": [16.7, 16.6, 28, 73]})
    return [*rows, {"name": "end"}]


def test_desktop_preserves_failures_brackets_and_separate_frames():
    rows = desktop_sample()
    profile = desktop(rows)
    assert profile["completed"]
    assert profile["summary"]["drag.ready_ms"]["p95_ms"] == 9
    assert profile["summary"]["drag.next_ms"]["p95_ms"] == 26
    assert profile["animations"]["switch"]["over_25ms"] == 2
    assert profile["animations"]["switch"]["over_50ms"] == 1
    assert not desktop(rows[:-1])["completed"]
    rows.insert(2, {"name": "switch", "status": "timeout"})
    report = desktop(rows)
    assert not report["completed"]
    assert report["summary"]["switch.ready_ms"]["timeouts"] == 1
    assert report["summary"]["switch.next_ms"]["valid"] == 100


def telemetry():
    def sample(i, phase, ms):
        return dict(
            phase=phase,
            ms=ms,
            cycle=i,
            secondary=(i + 4) // 5,
            restarts=(i + 19) // 20,
            ticks=i * 30,
            windows=2 if phase == "multiple" else 1,
            subscriptions=1 if phase == "playing" else 0,
            workerBusy=False,
            processes=7,
            threads=74,
            descriptors=308,
            pssKiB=410_000 + i,
        )

    rows = [sample(0, "start", 0)]
    for i in range(1, 481):
        rows.append(sample(i, "playing", i * 60_000 - 58_000))
        if (i - 1) % 5 == 0:
            rows.append(sample(i, "multiple", i * 60_000 - 26_000))
        rows.append(sample(i, "idle", i * 60_000))
    rows.extend((sample(480, "end", 28_800_100), sample(480, "closed", 28_801_000)))
    return rows


def test_eight_hours_requires_clean_shutdown_and_unbroken_cycle_records():
    rows = telemetry()
    result = soak(rows)
    assert result["completed_8h"]
    assert len(result["idle_per_60_cycles"]) == 8
    assert result["idle_after_warmup"]["pssKiB"]["min"] == 410_006
    assert result["idle_last_30"]["pssKiB"]["min"] == 410_451
    assert not soak(rows[:-1])["completed_8h"]
    assert not soak(rows[:3] + rows[4:])["completed_8h"]
    wrong = deepcopy(rows)
    wrong[3]["subscriptions"] = 1
    assert not soak(wrong)["completed_8h"]
    wrong = deepcopy(rows)
    wrong[-3]["cycle"] = 100
    assert not soak(wrong)["completed_8h"]
    wrong = deepcopy(rows)
    wrong[5]["ms"] = 1
    with pytest.raises(ValueError):
        soak(wrong)
    early = [{**row, "ms": row["ms"] // 2} for row in rows]
    assert not soak(early)["completed_8h"]
