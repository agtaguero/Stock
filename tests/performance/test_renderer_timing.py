"""Synthetic clocks verify the optional diagnostic channel without a running browser."""

from copy import deepcopy
from math import inf

import pytest

from .renderer_timing import align, overlap
from .summary import local_load
from .test_summary import load_logs


def capture():
    rows = load_logs(True)
    rows[0].update(
        timeFrames=True,
        sampleTree=True,
        rows=4000,
        symbols=2000,
        filesPerJob=2,
        fieldsPerRow=5,
        editions=0,
    )
    rows[0]["workload"] = rows[-1]["workload"] = "disclosures"
    for item in rows:
        if item.get("kind") != "complete":
            continue
        item.update(editions=0, checkedRows=item["files"] * 4000)
        item["observation"] = {
            "duration_ms": 100150,
            "samples": [
                dict(
                    ms=5000 + i * 10000,
                    pssKiB=400000,
                    threads=78,
                    descriptors=300,
                    processes=7,
                    cost_ms=10,
                )
                for i in range(10)
            ],
        }
        item["timeline"] = {
            "begin": -920,
            "end": 99275,
            "treeStart": -900,
            "drift": 0.1,
            "offset": [0, 0.5],
            "sent": [0] + [1000 * i + 49 for i in range(1, 100)],
            "tasks": [[-10, 61], [1000, 80]],
            "animation": [[-2, 55]],
            "major": [[6, 11, 65000, 42000]],
            "minor": [[1060, 4.9, None, None]],
        }
    return rows


def test_no_double_counting_and_counterpart_clocks():
    assert overlap([[-3, 8], [2, 4], [5.5, 3.7], [8, 10]], 0, 10) == 10
    assert overlap([[10, 30], [60, 20]], 11, 70) == 39
    assert overlap([[0, 3], [4, 1]], 3, 4) == 0
    rows = capture()
    report = local_load(rows)
    assert report["completed"]
    for data in report["renderer_timing"].values():
        assert data["events"] == dict(tasks=2, animation=1, major=1, minor=1)
        assert data["overlaps"]["all"] == dict(
            frames=100, tasks=2, animation=1, minor=0, major=1, either_gc=1, neither=98
        )
        assert data["overlaps"]["over_50"]["frames"] == 1
        assert data["overlaps"]["over_200"]["frames"] == 0
    entry = next(r for r in rows if r.get("kind") == "complete")
    aligned = align(entry["timeline"], rows[1:101], 100150)
    assert (aligned[0]["tasks_before"], aligned[0]["tasks_after"]) == (11, 40)
    assert (aligned[0]["major_before"], aligned[0]["major_after"]) == (5, 6)


@pytest.mark.parametrize(
    ("key", "bad"),
    [
        ("tasks", [[17, 33, "unapproved"]]),
        ("minor", [[300.5, 1, True, 31000]]),
        ("major", [[4, -5, 300, 200]]),
        ("animation", [[40, 67], [36, 60]]),
        ("tasks", [[inf, 5]]),
        ("end", 99000),
        ("end", 99230),
        ("begin", -500),
        ("treeStart", 3),
        ("sent", [1000 * i for i in range(100)]),
        ("offset", [0, 6]),
        ("drift", -5.5),
        ("unexpected", []),
    ],
)
def test_malformed_timeline(key, bad):
    rows = capture()
    rows[101]["timeline"][key] = bad
    with pytest.raises(ValueError):
        local_load(rows)


def test_trace_can_neither_disappear_nor_be_injected():
    source = capture()
    for i, name in [(0, "timeFrames"), (101, "timeline"), (0, "sampleTree")]:
        rows = deepcopy(source)
        del rows[i][name]
        with pytest.raises(ValueError):
            local_load(rows)
    source[1]["timeline"] = {}
    with pytest.raises(ValueError):
        local_load(source)
