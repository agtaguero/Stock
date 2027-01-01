"""Cross-check the four cells against single-day interventions on the original replay."""

from dataclasses import replace
from itertools import product
from pathlib import Path

import pytest

from services.simulation.p2_cases import CAPITALS, observation
from services.simulation.p2_channel_paths import coverage, paths
from services.simulation.p2_cohort import WAITS, Receipt, read_cohort, report
from tests.performance.p2_channel_paths import TARGET, inputs, reference

PLANS = inputs()
FIXTURES = Path(__file__).parents[1] / "performance" / "fixtures"
EXTRA = read_cohort(
    *((FIXTURES / f"channel-{suffix}.csv").read_bytes() for suffix in ("plans", "prints"))
)


def test_registered_review():
    assert TARGET.read_text() == reference()
    phone = paths(PLANS, 200_000, 1, "phone")
    assert phone["groups"]["all"]["counts"] == [10] * 4
    assert phone["final"] == [20296606, 20298205]
    assert phone["fees"] == [12694, 12695]
    mail = paths(PLANS, 200_000, 1, "email")
    assert mail["groups"]["all"] == {
        "plans": 20,
        "counts": [7, 9, 7, 10],
        "gained": 3,
        "lost": 0,
        "depends": 1,
        "noOrder": 0,
        "todayFirst": [2, 1],
        "historyFirst": [0, 3],
    }
    assert [p["status"] for p in mail["rows"][3]] == [
        "unconfirmed",
        "no_position",
        "unconfirmed",
        "complete",
    ]
    assert mail["rows"][0][-1]["filled"] == mail["rows"][3][-1]["filled"] == 400


@pytest.mark.parametrize(
    ("capital", "source", "wait"), list(product(CAPITALS, ("phone", "email"), WAITS[1:]))
)
def test_all_cells_via_rolling_prefix_including_missing_and_same_second_proofs(
    capital, source, wait
):
    actual = paths(PLANS, capital, wait, source)
    # Build a different sequence of input receipts instead of copying the
    # wallets under test. Use both channels for every replay, masking only
    # the channel absent on a given day.
    extra = "email" if source == "phone" else "phone"
    masked = tuple(replace(p, **{extra: Receipt(None, None)}) for p in PLANS)
    for i, cells in enumerate(actual["rows"]):
        variants = (
            masked[: i + 1],
            (*masked[:i], PLANS[i]),
            (*PLANS[:i], masked[i]),
            PLANS[: i + 1],
        )
        for k, variant in enumerate(variants):
            history = report(variant, capital, wait, "both")["rows"]
            # Masking a second route with no evidence can change the display
            # from failed to unknown. Its orders and balances remain identical.
            row = history[-1]
            if row["status"] == "unconfirmed" and cells[k]["status"] == "failed":
                assert getattr(PLANS[i], source).delivered is None
                assert getattr(PLANS[i], source).known < PLANS[i].stop
                row = {**row, "status": "failed"}
            assert row == cells[k]
    for k, mode in [(0, source), (3, "both")]:
        replay = report(PLANS, capital, wait, mode)
        assert [row[k] for row in actual["rows"]] == replay["rows"]
        assert actual["final"][int(k == 3)] == replay["final"]
        assert actual["fees"][int(k == 3)] == replay["fees"]
    groups = actual["groups"]
    for name, summary in groups.items():
        a, _, _, d = summary["counts"]
        assert sum(summary["todayFirst"]) == sum(summary["historyFirst"]) == d - a
        assert d - a == summary["gained"] - summary["lost"]
        if name == "all":
            assert summary["counts"] == [
                sum(pair)
                for pair in zip(groups["buy"]["counts"], groups["sell"]["counts"], strict=True)
            ]


def test_no_gain_in_total_can_hide_a_win_and_a_loss():
    r = paths(EXTRA, 200_000, 1, "email")
    assert [coverage(row) for row in r["rows"]] == [(1, 1, 1, 1), (0, 1, 0, 1), (1, 1, 0, 0)]
    totals = r["groups"]["all"]
    assert totals["counts"] == [2, 3, 1, 2]
    assert totals["gained"] == totals["lost"] == 1
    assert totals["todayFirst"] == [1, -1] and totals["historyFirst"] == [-1, 1]
    assert r["rows"][2][-1]["status"] == "no_position"
    # With no price at the end of the first day, do not present zero or
    # reuse the prior day's market value.
    missing = paths((replace(EXTRA[0], close=None),), 100_000, 1, "phone")
    assert missing["final"] == [None, None] and missing["groups"]["sell"]["plans"] == 0


def test_no_original_sell_means_no_channel_can_claim_it():
    r = paths(EXTRA[1:], 200_000, 1, "email")
    assert r["groups"]["all"]["noOrder"] == 2
    assert all(
        x["status"] == "no_source_order" and x["start"] is None for row in r["rows"] for x in row
    )


def test_late_known_tie_and_late_print_are_distinct():
    p = EXTRA[0]
    p = replace(
        p,
        phone=Receipt(10, 100),
        tape=(
            observation(p.day, 1, 99, 2039, 1000, delay=2),
            observation(p.day, 2, 100, 2039, 1000, delay=1),
            observation(p.day, 3, 101, 2039, 1000),
        ),
    )
    row = paths((p,), 200_000, 1, "phone")["rows"][0]
    assert [x["via"] for x in row] == ["phone", "both", "phone", "both"]
    assert all(x["start"] == 100 and x["filled"] == 100 for x in row)
    assert [step[0] for step in row[0]["steps"]] == [
        "not_after_activation",
        "not_after_activation",
        "filled",
    ]


@pytest.mark.parametrize(
    "change",
    [
        {"plans": ()},
        {"plans": EXTRA[::-1]},
        {"plans": (EXTRA[0], EXTRA[0])},
        {"capital": 100000.0},
        {"capital": 80000},
        {"wait": True},
        {"wait": 0},
        {"wait": 10},
        {"single": "both"},
    ],
)
def test_invalid_comparison(change):
    params = dict(plans=EXTRA, capital=100000, wait=1, single="phone")
    with pytest.raises(ValueError):
        paths(**(params | change))
