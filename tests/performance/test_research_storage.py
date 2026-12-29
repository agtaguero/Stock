import pytest

from tests.performance.research_storage import trial


def test_limited_competition_is_consistent_after_reopen(tmp_path):
    result = trial(tmp_path / "pool", 4, 4)
    assert result["attempts"] == 16
    assert (result["wins"], result["declines"], result["settled_fen_after_reopen"]) == (4, 12, 480)
    for stage in ("connection_and_begin", "through_commit"):
        values = list(result[stage].values())
        assert values == sorted(values)
    with pytest.raises(ValueError):
        trial(tmp_path / "too-many", 7, 3)
