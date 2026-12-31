"""Timing boundaries and missing probe checks including both orderings."""

import pytest

from .test_paired_launch import series
from .visible_launch import diagnose


def sample(mode="observe"):
    rows = series()
    rows[0]["mode"] = mode
    for row in rows[1:-1]:
        row.update(frame_us=row["welcome_us"], resume_us=row["welcome_us"] + 1)
    return rows


def test_probe_outside_locator_does_not_change_the_denom_or_noise_sign():
    data = sample()
    data[3].update(frame_us=700, resume_us=705)
    data[4].update(
        welcome_us=1_400_600, resume_us=1_400_601, total_us=data[4]["total_us"] + 1_400_000
    )
    result = diagnose(data, "observe")
    assert result["observed"]["a"]["locator_first"] == 1
    assert result["observed"]["b"]["slow"] == [1]
    assert result["observed"]["b"]["frame_also_slow"] == []
    assert result["observed"]["b"]["gap_over_400"] == [1]
    assert result["stages"]["b.wait"]["max_ms"] == 1400.001
    assert result["result"]["b_faster"] == 99
    assert result["stages"]["a.after"]["valid"] == 100
    assert diagnose(sample("frame"), "frame")["observed"] == {}


@pytest.mark.parametrize(
    "change",
    [
        dict(frame_us=True),
        dict(frame_us=0),
        dict(frame_us=602),
        dict(resume_us=599),
        dict(resume_us=1000),
        dict(frame_us=None),
        dict(welcome_us=None),
        dict(arm="b"),
        dict(extra=1),
        dict(kind="failed"),
        dict(total_us=-1),
    ],
)
def test_rejects_bad_or_missing_clocks(change):
    data = sample()
    data[3].update(change)
    with pytest.raises(ValueError):
        diagnose(data, "observe")


def test_cannot_mix_frame_only_and_observation():
    data = sample("frame")
    with pytest.raises(ValueError):
        diagnose(data, "observe")
    data[1]["frame_us"] -= 1
    with pytest.raises(ValueError):
        diagnose(data, "frame")
    with pytest.raises(ValueError):
        diagnose(series(), "observe")
