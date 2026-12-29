import pytest

from .capacity import benchmark


def test_file_roundtrip_and_filtered_queries_match_reference(tmp_path):
    result = benchmark(tmp_path, 3, 90, 2)
    assert result["rows"] == 3 * (238 + 1)
    assert [f["rows"] for f in result["files"]] == [270, 270, 174, 3]
    assert result["day_bytes"] > 0 and result["minute_bytes"] > 0
    assert result["summary"]["cross"]["valid"] == 2
    assert result["summary"]["symbol"]["valid"] == 2
    assert len(result["raw"]) == 6
    with pytest.raises(ValueError):
        benchmark(tmp_path, 5000, 238, 1)
