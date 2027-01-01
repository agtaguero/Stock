from pathlib import Path

import pytest

from .day_cursor import COUNT, DIGEST, PAIRS, analyze, read


def trial(faster=8):
    result = [{"commit": "f" * 40, "pairs": PAIRS}]
    for i in range(1, PAIRS + 1):
        order = ["before", "after"] if i % 4 in (1, 0) else ["after", "before"]
        for side in order:
            result.append(
                {
                    "pair": i,
                    "variant": side,
                    "requests": 1,
                    "digest": DIGEST[side],
                    "order": ["key", "pointer"] if i % 2 else ["pointer", "key"],
                    "samples": {
                        "key": [
                            [300 if side == "after" and i <= faster else 500, 16600]
                            for _ in range(COUNT)
                        ],
                        "pointer": [[900, 13400] for _ in range(COUNT)],
                    },
                }
            )
    return [*result, {"completed": PAIRS * 2}]


def test_summary_uses_each_launch_median_and_keeps_equal_pairs_and_frame_tails():
    data = trial(6)
    data[2]["samples"]["key"][0] = [0, 32000]
    data[13]["samples"]["key"][1] = [1600, 78000]
    summary = analyze(data)["microseconds"]
    k = summary["key"]
    assert k["met"] and k["dom"]["faster"] == 6 and k["dom"]["median_delta"] == -200
    assert k["dom"]["pairs"] == [-200] * 6 + [0, 0]
    assert k["frame"]["before"]["over32"] == 0
    assert k["frame"]["after"] == {"median": 16600, "p95": 16600, "max": 78000, "over32": 1}
    assert not summary["pointer"]["met"]
    assert not analyze(trial(5))["microseconds"]["key"]["met"]


def test_stable_threshold_uses_nearest_rank_and_retains_slow_events():
    data = trial()
    points = data[2]["samples"]["key"]
    for i in range(46):
        points[i][0] = 1501
    result = analyze(data)["microseconds"]["key"]
    assert result["dom"]["after"]["p95"] == 300 and result["met"]
    points[46][0] = 1500
    result = analyze(data)["microseconds"]["key"]
    assert result["dom"]["after"]["p95"] == 1500 and result["met"]
    points[46][0] = 1501
    assert not analyze(data)["microseconds"]["key"]["met"]


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d.pop(),
        lambda d: d.pop(4),
        lambda d: d[0].update(commit="f" * 39),
        lambda d: d[-1].update(completed=16.0),
        lambda d: d[1].update(variant="after"),
        lambda d: d[4].update(digest=DIGEST["after"]),
        lambda d: d[1].update(pair=True),
        lambda d: d[8].update(requests=True),
        lambda d: d[10].update(requests=2),
        lambda d: d[7].update(order=["key", "pointer"]),
        lambda d: d[8].update(quote="forbidden"),
        lambda d: d[1]["samples"].pop("key"),
        lambda d: d[2]["samples"]["key"].pop(),
        lambda d: d[10]["samples"]["key"].append([300, 500]),
        lambda d: d[3]["samples"]["pointer"][6].reverse(),
        lambda d: d[2]["samples"]["key"][2].__setitem__(0, -1),
        lambda d: d[2]["samples"]["key"][2].__setitem__(1, 1.0),
        lambda d: d[2]["samples"]["key"][2].__setitem__(0, False),
    ],
)
def test_refuses_invalid_and_unexpected_observations(change):
    data = trial()
    change(data)
    with pytest.raises(ValueError):
        analyze(data)


def test_rejects_repeated_fields_and_unbounded_results(tmp_path: Path):
    sample = tmp_path / "test.jsonl"
    for contents in ('{"commit":"x","commit":"y"}', " " * 160001):
        sample.write_text(contents)
        with pytest.raises(ValueError):
            read(sample)
