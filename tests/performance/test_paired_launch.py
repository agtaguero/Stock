"""Synthetic startup data. The common cost grows across each neighboring pair."""

from typing import Any

import pytest

from .paired_launch import analyze, read_records


def series(pairs=100):
    rows = [dict(kind="start", pairs=pairs)]
    for pair in range(pairs + 1):
        order = "ab" if not pair or pair % 4 in (0, 1) else "ba"
        for arm in order:
            v = 1000 * pair + 2000 + (300 if arm == "a" else 0) if pair else 6_000_000
            rows.append(
                dict(
                    kind="launch" if pair else "init",
                    arm=arm,
                    pair=pair,
                    load_us=v - 1000,
                    welcome_us=600,
                    search_us=400,
                    total_us=v,
                )
            )
    return [*rows, dict(kind="end", pairs=pairs)]


def test_balanced_run_does_not_pool_initialization_or_subtract_percentiles():
    samples = series()
    samples[3].update(total_us=5_000_000, load_us=4_999_000)
    samples[4].update(total_us=5_000_001, load_us=4_999_001)
    result = analyze(samples)
    assert result["completed"] and result["summary"]["a.total"]["valid"] == 100
    assert result["initial_ms"] == dict(a=6000, b=6000) and result["over_5s"] == dict(a=0, b=1)
    assert result["b_faster"] == 99 and result["b_slower"] == 1
    assert result["paired_median_ms"] == -0.3
    assert result["by_order_ms"] == dict(ab=-0.3, ba=-0.3)
    assert not analyze(series(96))["completed"]


@pytest.mark.parametrize(
    "patch",
    [
        dict(kind="failed"),
        dict(load_us=False),
        dict(search_us=-1),
        dict(total_us=0),
        dict(load_us=1000),
        dict(pair=True),
        dict(arm="b"),
        dict(kind="init"),
        dict(extra="not permitted"),
        dict(total_us=180000001, load_us=179999001),
    ],
)
def test_invalid_or_missing_launch_disqualifies_whole_run(patch):
    samples = series()
    samples[3].update(patch)
    for data in (samples, samples[:-1], samples[1:], samples[0:3] + samples[4:]):
        with pytest.raises(ValueError):
            analyze(data)


@pytest.mark.parametrize("part", [0, 1, 5, -1])
def test_reject_incomplete_and_extra_fields(part):
    rows: list[Any] = series()
    rows[part]["origin"] = "unapproved"
    with pytest.raises(ValueError):
        analyze(rows)
    rows[part] = None
    with pytest.raises(ValueError):
        analyze(rows)


def test_no_duplicate_json_keys_or_oversize_input(tmp_path):
    log = tmp_path / "log.jsonl"
    log.write_bytes(b'{"pairs":100,"pairs":100}\n')
    with pytest.raises(ValueError, match="duplicate"):
        read_records(log)
    log.write_bytes(b" " * (512 * 1024 + 1))
    with pytest.raises(ValueError, match="oversized"):
        read_records(log)
