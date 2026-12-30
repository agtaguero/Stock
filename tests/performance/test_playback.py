"""Clock, gap and coverage controls. No test fixtures are measurement records."""

import csv
import io
import json

import pytest

from . import playback
from .summary import continuous
from .test_continuous import session


@pytest.mark.parametrize(
    ("start", "end", "expected"),
    [
        (0, 200, "within"),
        (200, 200, "within"),
        (201, 201, "before"),
        (200, 401, "after"),
        (201, 401, "before"),
        (201, 402, "both"),
        (200, 400, "combined"),
        (100, 201, "combined"),
    ],
)
def test_single_and_combined_wait_are_distinct(start, end, expected):
    assert playback.phase({"ready_ms": start, "next_ms": end}) == expected


def test_previous_callback_is_not_the_current_senders_clock():
    data = [
        {"ready_ms": 7, "next_ms": 280, "gap_us": None},
        {"ready_ms": 1, "next_ms": 51, "gap_us": 1_500_001},
        {"ready_ms": 100, "next_ms": 201, "gap_us": 1_500_000},
        {"ready_ms": 170, "next_ms": 340, "gap_us": 1_501_000},
    ]
    assert playback.split(data) == {
        "ticks": 4,
        "slow": 3,
        "before": 0,
        "after": 1,
        "both": 0,
        "combined": 2,
        "second_longer_among_slow": 2,
        "wide": 2,
        "slow_and_wide": 1,
    }


def observed():
    samples = [r for r in session("bridge", 6) if r["kind"] == "tick"]
    refs = [[r["sequence"], r["elapsed_us"], r["elapsed_us"] // 1000 - 5000] for r in samples]
    return samples, refs


def test_relative_origin_uses_middle_estimate_and_includes_endpoints():
    rows, refs = observed()
    refs[1][2] -= 34
    refs[2][2] += 6
    nearby = playback.align(rows, refs[:3], display=False)
    assert nearby.spread_us == 40000
    assert nearby.clock[0] == -5000000
    assert nearby.around(-2000000, 2) == rows[1:]
    assert nearby.around(-2000001, 2) == rows[1:-1]
    assert nearby.around(-2000000, 3) is None
    assert nearby.around(-3000001, 2) is None


def test_incomplete_and_empty_windows_have_no_measured_zero():
    other = playback.Relative([{"next_ms": 203}], [100], 0)
    left = playback.Relative([{"gap_us": None}, {"gap_us": 8000000}], [0, 8000000], 0)
    assert playback.nearby([left], other, 4000000, 2) == ([None], None)
    assert playback.nearby([left], other, 7000000, 2) == ([None], None)
    assert playback.nearby([left], other, 6000000, 2) == ([8000000], None)


@pytest.mark.parametrize(
    "bad", ["repeat", "drift", "count", "fraction", "sequence", "clock", "type"]
)
def test_corrupt_write_mark_rejected(bad):
    rows, refs = observed()
    marks = refs[:3]
    if bad == "repeat":
        marks[1] = marks[0]
    elif bad == "drift":
        marks[2][2] += 101
    elif bad == "count":
        marks.pop()
    elif bad == "fraction":
        marks[0][2] = 0.5
    elif bad == "sequence":
        marks[2][0] += 100
    elif bad == "clock":
        marks[2][1] += 1
    else:
        marks[0] = False
    with pytest.raises(ValueError):
        playback.align(rows, marks, display=False)
    with pytest.raises(ValueError):
        playback.align(rows, refs[1:2], display=True)


def test_replay_paths_validate_unique_whole_runs(tmp_path, monkeypatch):
    monkeypatch.setattr(playback, "RUNS", {"a": ("P1.5", "first-"), "b": ("P1.5", "final-")})
    folder = tmp_path / "Stock-P1.5-measurements"
    folder.mkdir()

    def save(mode, prefix, count, gap):
        rows = session(mode, count, gap)
        base = folder / (prefix + mode)
        base.with_suffix(".jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows))
        base.with_suffix(".json").write_text(json.dumps(continuous(rows)))

    save("display", "first-", 12, 1000000)
    with pytest.raises(ValueError, match="full run"):
        playback.load(tmp_path)
    save("display", "first-", 10072, 1000000)
    save("bridge", "first-", 28200, 1000000)
    save("display", "final-", 10072, 1000000)
    with pytest.raises(ValueError, match="repeated clock"):
        playback.load(tmp_path)
    save("display", "final-", 10072, 1000100)
    save("bridge", "final-", 28200, 1000100)
    assert len(playback.load(tmp_path)) == 4
    (folder / "first-display.json").write_text("{}")
    with pytest.raises(ValueError, match="mismatched summary"):
        playback.load(tmp_path)


def test_retain_ordinary_frames_and_all_eligible_denominators():
    sessions = {}
    marks = {}
    for key in playback.RUNS:
        for mode in ("display", "bridge"):
            name = key + "-" + mode
            ticks = [r for r in session(mode, 31) if r["kind"] == "tick"]
            sessions[name] = ticks
            if mode == "bridge":
                marks[name] = [
                    [t["sequence"], t["elapsed_us"], t["elapsed_us"] // 1000 - 30000]
                    for t in ticks[5:8]
                ]
            elif key in ("p16", "p17"):
                marks[name] = [[ticks[-1]["sequence"], ticks[-1]["elapsed_us"], 0]]
    sessions["p17-display"][15].update(next_ms=206, ready_ms=186)
    sessions["p17-display"][13].update(gap_us=1500001)
    sessions["p15-bridge"][20].update(gap_us=1250000)
    sessions["p16-display"][10].update(next_ms=201)
    info, text = playback.measure(sessions, marks)
    rows = list(csv.DictReader(io.StringIO(text)))
    assert [(r["run"], r["phase"]) for r in rows] == [
        ("p16", "combined"),
        ("p17", "within"),
        ("p17", "combined"),
    ]
    assert rows[0]["p16_max_display_5s_ms"] == ""
    assert rows[2]["p16_max_display_5s_ms"] == "201"
    assert rows[2]["p15_max_gap_5s_us"] == "1250000"
    assert rows[2]["next_gap_us"] == "1000000"
    batch = info["nearby"]["5s"]
    assert batch["slow"]["prior_slow"] == 1
    assert batch["slow"]["any_over_1250"] == 0
    assert batch["other"]["four"] == 20
    assert batch["other"]["windows"] == 30
    assert info["nearby"]["2s"]["slow"]["prior_slow"] == 0
    same, all_rows = playback.measure(sessions, marks, full=True)
    assert info == same
    assert len(list(csv.DictReader(io.StringIO(all_rows)))) == 124
    marks["p17-display"][0][2] += 1
    with pytest.raises(ValueError, match="reference"):
        playback.measure(sessions, marks)
    del marks["p16-display"]
    with pytest.raises(ValueError, match="wrong alignment"):
        playback.measure(sessions, marks)


@pytest.mark.parametrize(("version", "prefix"), [("P1.6", "p16-"), ("P1.7", "p17-")])
def test_use_published_endurance_names_without_manual_renaming(
    tmp_path, monkeypatch, version, prefix
):
    monkeypatch.setattr(playback, "RUNS", {"edition": (version, "endurance/")})
    folder = tmp_path / f"Stock-{version}-measurements" / "endurance"
    folder.mkdir(parents=True)
    for mode, n in (("display", 10072), ("bridge", 28200)):
        records = session(mode, n, 1000000)
        (folder / (mode + ".jsonl")).write_text("".join(json.dumps(r) + "\n" for r in records))
        (folder / (prefix + mode + ".json")).write_text(json.dumps(continuous(records)))
        # An unrelated unprefixed file may not stand in for the versioned summary.
        (folder / (mode + ".json")).write_text("{}")
    result = playback.load(tmp_path)
    assert len(result["edition-display"]) == 10072 and len(result["edition-bridge"]) == 28200
    (folder / (prefix + "bridge.json")).write_text("{}")
    with pytest.raises(ValueError, match="mismatched summary"):
        playback.load(tmp_path)
