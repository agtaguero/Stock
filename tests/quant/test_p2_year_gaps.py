"""Property checks for B-YEAR/1. Exact integers, including thresholds far beyond JS numbers."""

from collections.abc import Sequence
from copy import deepcopy
from itertools import combinations
from random import Random
from typing import Any

import pytest

from services.quant.p2_year import UNIT, review, sample
from services.quant.p2_year_gaps import FEES, SLOTS, STRESS, study
from tests.performance.year_gaps import OUTPUT, exercise, render


def tape(values: Sequence[int | None]) -> list[dict[str, Any]]:
    return [
        dict(
            days=list(dates),
            gross=None if x is None else [str(x), "0", "0", "0"],
            issue="signal-missing" if x is None else "",
        )
        for dates, x in zip(SLOTS, list(values) + [None] * (len(SLOTS) - len(values)), strict=True)
    ]


def test_original_is_still_closed():
    assert OUTPUT.read_text(encoding="utf8") == render()
    annual = review(sample())["stages"][2]
    old = deepcopy(annual)
    actual = study(annual["rows"])
    assert annual == old
    assert actual == exercise()["results"]
    assert len(actual) == 28
    assert sum(len(v["scenarios"]) for v in actual) == 308
    assert [(v["pick"], v["other"], v["fee"]) for v in actual] == [
        (p, o, f) for p in (0, 1) for o in (3, 2) for f in FEES
    ]
    assert [v["status"] for v in annual["all"]["checks"]] == ["failed", "weak"]
    for pick in (0, 1):
        row = actual[pick * 14]
        original = annual["all"]["checks"][pick]
        assert (row["total"], row["wins"], row["ties"]) == (
            original["edge"],
            original["wins"],
            original["ties"],
        )
    assert [r["cost"] for r in actual[::7]] == ["0", "0", "19", "13"]
    assert [r["minimum"] for r in actual[::7]] == ["183", "248", "-222", "-157"]
    assert actual[14]["removal"] == dict(
        state="reversed", first=40, last=68, taken=3, before="2820248", remaining="-1755679"
    )
    assert [SLOTS[i][0] for i in (40, 49, 68)] == ["2026-07-07", "2026-08-13", "2026-11-10"]
    assert actual[14]["omitted"][-1] == dict(count=55, total="3519735")
    assert actual[17]["cost"] == "19" and int(actual[17]["total"]) > 0 > int(actual[18]["total"])


def test_omitted_quarter_uses_signal_not_entry_or_exit():
    across = next(
        i
        for i, v in enumerate(SLOTS)
        if v[0][:7] in {"2026-03", "2026-06", "2026-09"} and v[0][:7] != v[2][:7]
    )
    values: list[int | None] = [None] * len(SLOTS)
    values[across] = 7
    position = int(SLOTS[across][0][5:7]) // 3 - 1
    got = study(tape(values))[0]
    assert got["omitted"][position] == dict(count=0, total=None)
    assert got["omitted"][(position + 1) % 4] == dict(count=1, total="7")
    assert got["removal"] == dict(state="all", first=across)


@pytest.mark.parametrize(
    "values,cut,fee",
    [
        ([], None, None),
        ([0], "1", "0"),
        ([1], "0", "1"),
        ([-1], "1", "0"),
        ([79 * UNIT], "0", "79"),
        ([-79 * UNIT], "2", "0"),
        ([0] * 80, None, "0"),
        ([UNIT] * 80, None, "1"),
        ([10**25], str((-(10**25)) // (79 * UNIT) + 1), str(10**21)),
    ],
)
def test_zero_and_single_unit_boundaries(values, cut, fee):
    actual = study(tape(values))[0]
    assert (actual["minimum"], actual["cost"]) == (cut, fee)
    if not values:
        assert (
            not actual["scenarios"]
            and actual["total"] is None
            and actual["removal"] == {"state": "empty"}
        )
    if len(values) == 80:
        assert not actual["scenarios"]
    if fee == "1" and len(values) == 80:
        assert actual["removal"] == dict(state="all", first=0)


def test_stable_best_first_holes_and_exact_tie():
    got = study(tape([None, 7, -7, 7, 0]))[0]
    assert got["removal"] == dict(
        state="reversed", first=1, last=1, taken=1, before="7", remaining="0"
    )
    assert (got["wins"], got["ties"], got["losses"]) == (2, 1, 1)


def test_independent_critical_values_and_minimal_subsets():
    rng = Random(20270101)
    for n in range(1, 10):
        for _ in range(8):
            inputs = [rng.randrange(-500000, 850001) for _ in range(n)]
            for r in study(tape(inputs))[:7]:
                total = sum(inputs) - n * r["fee"] * UNIT
                cost = int(r["cost"])
                assert cost >= 0 and sum(inputs) <= cost * n * UNIT
                if cost:
                    assert sum(inputs) > (cost - 1) * n * UNIT
                gap = int(r["minimum"])
                scale = (80 - n) * UNIT
                assert total + gap * scale > 0 >= total + (gap - 1) * scale
                assert list(map(int, r["scenarios"])) == [total + x * scale for x in STRESS]
                assert n == r["wins"] + r["ties"] + r["losses"]
                values = [v - r["fee"] * UNIT for v in inputs]
                out = r["removal"]
                if total <= 0:
                    assert out == {"state": "behind"}
                else:
                    # Inspect all subsets, not just a ranked prefix.
                    k = next(
                        i
                        for i in range(1, n + 1)
                        if any(total - sum(comb) <= 0 for comb in combinations(values, i))
                    )
                    if k == n:
                        assert out["state"] == "all"
                    else:
                        assert out["taken"] == k and int(out["before"]) > 0 >= int(out["remaining"])


@pytest.mark.parametrize(
    "bad", [["0"] * 3, ["01"] * 4, ["-0"] * 4, [".0"] * 4, [False] * 4, ["0" * 35] * 4, None]
)
def test_no_false_rows(bad):
    rows = tape([1])
    rows[0]["gross"] = bad
    with pytest.raises(ValueError):
        study(rows)


def test_year_cannot_shift_to_remove_a_missing_reading():
    rows = tape([None, 0])
    for invalid in (rows[1:], rows + rows[:1], rows[::-1], [rows[1], *rows[1:]]):
        with pytest.raises(ValueError):
            study(invalid)
    rows[0]["gross"] = ["0"] * 4
    with pytest.raises(ValueError):
        study(rows)
    del rows[0]["gross"]
    with pytest.raises(ValueError):
        study(rows)
