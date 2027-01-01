"""The first launch of each arm and mode is a warm-up, never an accepted replacement."""

import json

import pytest

from tests.performance.compare_ubuntu import plan, verify


def samples(trial: int):
    rows = []
    for step in plan(trial):
        _, mode, pair, arm = step
        delay = 98 if not pair else pair - 6 if arm == "B" else 0
        rows.append(
            dict(
                id=list(step),
                clicks=[1, 2] if mode == "native" else [],
                input_us=300,
                read_us=2,
                after_us=100 + delay,
                first_us=102 + delay,
                last_us=10,
            )
        )
    return rows


@pytest.mark.parametrize("trial", [1, 2])
def test_separate_arms_and_input_paths_with_opposite_order(trial):
    data = samples(trial)
    assert len(data) == 52
    assert data[0]["id"] == ([1, "native", 0, "A"] if trial == 1 else [2, "inline", 0, "B"])
    order = "".join(row["id"][-1] for row in data[2:26])
    assert order == ("ABBABAAB" if trial == 1 else "BAABABBA") * 3
    result = verify(trial, [json.dumps(row) for row in data])
    assert len(result["warm"]) == 4
    for mode in ("native", "inline"):
        assert result[mode]["first_us"] == {
            "a": [102, 102],
            "b": [102.5, 108],
            "lower": 5,
            "tied": 1,
            "higher": 6,
            "delta": 0.5,
        }
        assert result[mode]["last_us"]["tied"] == 12
        assert result[mode]["second_clicks"]["A"] == (12 if mode == "native" else 0)


def test_reject_missing_mixed_and_unexpected_data():
    rows = samples(1)
    for data in (rows[1:], rows[:-1], rows + [rows[0]], [rows[1], *rows[1:]], samples(2)):
        with pytest.raises(ValueError):
            verify(1, list(map(json.dumps, data)))
    for i, update in (
        (0, {"id": [1, "native", False, "A"]}),
        (4, {"first_us": 110}),
        (26, {"clicks": [1, 1]}),
        (0, {"clicks": [1]}),
        (5, {"clicks": [True, 2]}),
        (10, {"clicks": [1, 3]}),
        (8, {"last_us": 0}),
        (14, {"input_us": True}),
        (27, {"more": 1}),
        (42, {"failed": True}),
    ):
        altered = rows.copy()
        altered[i] = {**altered[i], **update}
        with pytest.raises(ValueError):
            verify(1, list(map(json.dumps, altered)))
