"""Counterexamples for P0 0.3, M09 and versioned offline verification."""

from dataclasses import FrozenInstanceError, replace

import pytest

from services.quant.datasets import CLOSE, MEMBER, Fact, freeze
from services.quant.factors import price_factors
from services.quant.fixtures import SYMBOL, observation

DAYS = ("2026-03-30", "2026-03-31", "2026-04-01")
CUTOFF = "2026-04-01T15:10:00+08:00"
LATER = "2026-07-10T09:30:00+08:00"
FINANCIAL = "revenue_yuan:2025-annual"


def freeze_at(facts, as_of=CUTOFF):
    return freeze(facts, batch_id="snapshot-test", as_of=as_of, sessions=DAYS, members=[SYMBOL])


def source():
    return [
        observation("2025-01-10", MEMBER, 1, "09:25:00"),
        observation(DAYS[0], CLOSE, 1000, "15:00:00"),
        observation(DAYS[1], CLOSE, 1050, "15:00:00"),
        observation(DAYS[2], CLOSE, 1100, "15:00:00"),
    ]


def test_delisting_backfill_and_future_price_do_not_change_the_past():
    original = source()
    early = freeze_at(original)
    original_report = Fact(
        instrument_id=SYMBOL,
        session_date="2025-12-31",
        field=FINANCIAL,
        value=1_000_000_000,
        revision=1,
        published_at="2026-03-20T18:00:00+08:00",
        received_at="2026-07-01T08:00:00+08:00",
        available_at="2026-07-01T08:01:00+08:00",
    )
    correction = replace(
        original_report, revision=2, value=800_000_000, published_at="2026-06-10T12:00:00+08:00"
    )
    original.extend(
        [
            original_report,
            correction,
            observation("2026-04-02", CLOSE, 2200, "15:00:00"),
            observation("2026-06-20", MEMBER, 0, "09:00:00"),
        ]
    )
    past = freeze_at(reversed(original))
    assert past == early
    assert past.dataset_id == early.dataset_id
    assert past.members == (SYMBOL,)
    assert all(row.field != FINANCIAL for row in past.facts)
    assert price_factors(past, SYMBOL) == price_factors(early, SYMBOL)
    assert price_factors(past, SYMBOL)["return_pct"] == 10
    later = freeze_at(original, LATER)
    assert later.members == ()
    assert [row.value for row in later.facts if row.field == FINANCIAL] == [800_000_000]
    with pytest.raises(ValueError, match="pool"):
        price_factors(later, SYMBOL)
    with pytest.raises(FrozenInstanceError):
        past.facts[0].revision = 100


@pytest.mark.parametrize(
    "changes",
    [
        {"published_at": LATER},
        {"available_at": LATER},
        {"received_at": LATER, "available_at": LATER},
    ],
)
def test_each_visibility_gate_precedes_revision_selection(changes):
    rows = source()
    correction = replace(rows[-1], value=1500, revision=2, **changes)
    assert freeze_at([correction, *rows]) == freeze_at(rows)
    updated = freeze_at([correction, *rows], LATER)
    assert price_factors(updated, SYMBOL)["return_pct"] == 50


def test_one_announcement_repeated_three_times_then_corrected():
    first = observation("2026-03-31", "announcement:01", "原公告", "15:00:00")
    next_version = replace(first, revision=2, available_at=LATER, value="更正")
    events = [first, first, next_version, first]
    assert freeze_at(events).facts == (first,)
    assert freeze_at(events, LATER).facts == (next_version,)


def test_conflicting_replays_and_invalid_calendars_are_rejected():
    rows = source()
    other = replace(rows[-1], value=1101)
    with pytest.raises(ValueError, match="conflicting"):
        freeze_at([*rows, other])
    with pytest.raises(ValueError, match="offset"):
        freeze_at(rows, "2026-04-01T15:10:00")
    with pytest.raises(ValueError, match="validation"):
        replace(rows[-1], received_at=LATER)
    for days in (DAYS[::-1], DAYS + (DAYS[2],), DAYS + ("2026-04-02",)):
        with pytest.raises(ValueError, match="sessions"):
            freeze(rows, batch_id="t", sessions=days, as_of=CUTOFF, members=[SYMBOL])
