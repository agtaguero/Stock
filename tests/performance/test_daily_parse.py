from dataclasses import replace

import pytest

from services.market.imports import parse_daily

from .daily_parse import CASES, compare, fixture, timings


def test_replays_rotate_each_reader_into_every_position_and_emit_only_timings():
    raw = compare(parse_daily, parse_daily, rounds=3, symbols=3)
    assert raw["rows"] == 12
    assert len(raw["trials"]) == 72
    assert all(set(t) == {"source", "name", "cpu_us", "elapsed_us"} for t in raw["trials"])
    assert tuple(timings(raw)) == CASES
    readers = ("previous", "initial", "current")
    for case in CASES:
        actual = [t["name"] for t in raw["trials"] if t["source"] == case]
        for i in range(3):
            group = readers[i:] + readers[:i]
            assert actual[6 * i : 6 * i + 6] == [*group, *reversed(group)]


def test_daily_baseline_matches_the_repeated_file_without_the_last_two_fields():
    base = fixture("base", 4).splitlines()
    few = fixture("few", 4).splitlines()
    assert base == [line.rsplit(b",", 2)[0] for line in few]
    for case in CASES:
        assert fixture(case, 4) == fixture(case, 4)


@pytest.mark.parametrize("item", ["reference", "amount", "warnings", "count", "hash"])
def test_reject_changed_results_even_if_file_length_is_the_same(item):
    def changed(data, **kwargs):
        result = parse_daily(data, **kwargs)
        if item == "warnings":
            return replace(result, warnings=("unexpected",))
        if item == "count":
            return replace(result, discrepancy_count=1)
        if item == "hash":
            return replace(result, sha256="invalid")
        row = result.rows[-1]
        row = (
            replace(row, pre_close_fen=None) if item == "reference" else replace(row, amount_fen=0)
        )
        return replace(result, rows=(*result.rows[:-1], row))

    with pytest.raises(ValueError, match="outputs differ"):
        compare(parse_daily, changed, rounds=1, symbols=2)


@pytest.mark.parametrize("n", [0, True, 5001, 1.5])
def test_fixture_requires_a_whole_number_of_symbols_within_the_row_limit(n):
    with pytest.raises(ValueError, match="invalid daily fixture"):
        fixture("base", n)


def test_p19_rotates_the_previous_and_current_releases_without_a_third_reader():
    raw = compare(parse_daily, None, rounds=2, symbols=5)
    assert raw["rows"] == 20
    assert len(raw["trials"]) == 32
    for case, sample in timings(raw).items():
        assert tuple(sample) == ("previous", "current")
        assert [t["name"] for t in raw["trials"] if t["source"] == case] == [
            "previous",
            "current",
            "current",
            "previous",
            "current",
            "previous",
            "previous",
            "current",
        ]
