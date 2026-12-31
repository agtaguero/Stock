"""No erased plans, no skipped valuations, no cross-account or cross-period excess."""

import json
from dataclasses import replace
from datetime import date

import pytest

from services.simulation.p2_quarter import (
    Close,
    mark_path,
    notification,
    sessions,
    summarize,
    versus,
)
from tests.performance.p2_quarter import DAYS, REPORT, exercise, orders, path, price


def flat():
    return tuple(Close(day, 10000, 3500, 0, 1, 1) for day in DAYS)


def test_all_four_capitals_all_paths_match_before_exposing_the_comparison():
    actual = exercise()
    assert json.loads(REPORT.read_bytes()) == actual
    assert len(DAYS) == 61 and len(actual["trials"]) == 4
    assert DAYS[0] == date(2026, 10, 8) and DAYS[-1] == date(2026, 12, 31)
    for trial in actual["trials"]:
        assert len(trial["runs"]) == 17
        assert trial["receipts"] == dict(
            phone=dict(confirmed=24, failed=4, unknown=3, delivered=12, known=25, p95=18),
            email=dict(confirmed=21, failed=2, unknown=8, delivered=41, known=55, p95=50),
        )
        for run in trial["runs"]:
            summary = run["summary"]
            assert summary["complete"] == 61
            assert summary["plans"] == sum(run["statuses"].values())
            assert summary["covered"] == sum(
                run["statuses"].get(x, 0) for x in ("partial", "complete")
            )
            if run["book"] == "B":
                assert summary["plans"] == 31
            if summary["breach"] or run["book"] == "BASE":
                assert run["relative"] == dict(gap=None, increment=None)
            else:
                assert run["relative"]["gap"] - 37500 == run["relative"]["increment"]
    base, _, b, one, five, fifteen, thirty, phone, *_ = actual["trials"][1]["runs"]
    assert base["summary"]["pnl"] == 131189
    assert b["summary"]["pnl"] == 21715 and b["relative"]["increment"] == -146974
    assert [r["summary"]["covered"] for r in (one, five, fifteen, thirty, phone)] == [
        24,
        25,
        21,
        12,
        22,
    ]
    assert thirty["summary"]["pnl"] == 165168 and thirty["summary"]["breach"] == "2026-10-20"
    assert phone["relative"]["increment"] == -265638


@pytest.mark.parametrize(
    "bad", [(2024, 4), (2028, 1), (2026, True), (2026, 0), (2026, 5), (2026.0, 4)]
)
def test_calendar_bounds(bad):
    with pytest.raises(ValueError):
        sessions(*bad)


@pytest.mark.parametrize("key", ["equity", "holding", "fees"])
@pytest.mark.parametrize("index", [0, 19, 60])
def test_missing_single_value_suppresses_whole_period_even_with_final_close(key, index):
    rows = list(flat())
    rows[index] = replace(rows[index], **{key: None})
    item = summarize(2026, 4, 10000, tuple(rows))
    assert item["complete"] == 60 and item["plans"] == 61
    assert all(item[k] is None for k in ("drawdown", "pnl", "fees", "exposure"))
    assert versus(item, item, 0, same_basis=True)["gap"] is None


def test_coverage_is_not_imputed_and_does_not_turn_a_zero_into_an_unknown():
    rows = flat()
    item = summarize(2026, 4, 10000, (replace(rows[0], plans=None, filled=None), *rows[1:]))
    assert item["covered"] is item["plans"] is None
    assert item["drawdown"] == item["pnl"] == item["fees"] == 0 and not item["breach"]
    assert item["high"] is item["low"] is None
    assert item["exposure"] == 3500
    assert versus(item, item, 0, same_basis=True) == dict(gap=0, increment=0)
    assert versus(item, item, None, same_basis=True) == dict(gap=0, increment=None)
    missing = summarize(2026, 4, 10000, rows[1:])
    assert missing["pnl"] is missing["plans"] is None


def test_exposure_and_drawdown_use_unrounded_fractions_and_first_tie():
    rows = tuple(replace(r, equity=1_000_000, holding=350_000) for r in flat())
    normal = summarize(2026, 4, 1_000_000, rows)
    high = summarize(2026, 4, 1_000_000, (*rows[:-1], replace(rows[-1], holding=350_001)))
    assert normal["exposure"] == high["exposure"] == 3500 and normal["breach"] is None
    assert high["breach"] == "2026-12-31"
    for a, b in (
        (normal, high),
        (high, normal),
        (normal, dict(normal, period="2026Q1")),
        (normal, dict(normal, capital=20000)),
    ):
        assert versus(a, b, 1, same_basis=True) == dict(gap=None, increment=None)
    assert versus(normal, normal, 0, same_basis=False)["gap"] is None
    first = replace(rows[0], equity=750000, holding=0)
    end = replace(rows[-1], equity=750000, holding=0)
    draw = summarize(2026, 4, 1000000, tuple(reversed((first, *rows[1:-1], end))))
    assert (draw["high"], draw["low"], draw["drawdown"]) == ("OPEN", "2026-10-08", 2500)
    loss = summarize(2026, 4, 1000000, (*rows[:-1], replace(end, equity=0)))
    assert loss["pnl"] == -1000000 and loss["drawdown"] == 10000


@pytest.mark.parametrize(
    "patch",
    [
        dict(day=DAYS[1]),
        dict(day=date(2026, 10, 1)),
        dict(day=date(2026, 9, 30)),
        dict(fees=-1),
        dict(holding=True),
        dict(holding=10001),
        dict(filled=None),
        dict(filled=2),
        dict(plans=10001),
        dict(equity=10**12),
        dict(holding=3.2),
    ],
)
def test_refuse_duplicate_dates_and_invalid_economics(patch):
    rows = flat()
    with pytest.raises(ValueError):
        summarize(2026, 4, 10000, (replace(rows[0], **patch), *rows[1:]))


@pytest.mark.parametrize("bad", [True, 0, -1, 1.0, 10**12])
def test_require_positive_opening(bad):
    with pytest.raises(ValueError):
        summarize(2026, 4, bad, flat())


def test_new_close_is_required_between_plans_and_cash_is_carried_only_once():
    baseline = path("BASE")
    assert baseline["daily"][1][1] != baseline["daily"][0][1]
    assert baseline["daily"][1][7:] == baseline["daily"][0][7:]
    assert baseline["daily"][1][3:7] == [0, 0, 0, None]
    marks = {day: price(i) for i, day in enumerate(DAYS)}

    def run():
        return mark_path(2026, 4, marks, orders("BASE"), 200000, "both", 0)

    marks[DAYS[1]] = None
    missing = run()
    assert missing["daily"][1][1] is None and missing["summary"]["pnl"] is None
    marks[DAYS[0]] = 10
    with pytest.raises(ValueError):
        run()
    del marks[DAYS[0]]
    with pytest.raises(ValueError):
        run()


def test_proofs_without_source_orders_never_count_as_deliveries():
    traces = path("B")["orders"]
    assert notification(orders("B"), [dict(row, ordered=None) for row in traces], "email") == dict(
        confirmed=0, failed=0, unknown=0, delivered=None, known=None, p95=None
    )
    with pytest.raises(ValueError):
        notification(orders("B"), traces[::-1], "email")
    with pytest.raises(ValueError):
        notification(orders("B"), traces[:-1], "phone")
