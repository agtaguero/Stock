"""Three independent clocks and query modes for financial disclosures (M09)."""

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest

from services.market import demo, history
from services.market.diagnostics import diagnostics
from services.market.fundamentals import (
    YI_FEN,
    MissingEvidence,
    Report,
    Timing,
    View,
    backfill_example,
    lookup,
)
from services.market.instruments import SHANGHAI


def cutoff(month, day, hour=10):
    return datetime(2026, month, day, hour, tzinfo=SHANGHAI)


def test_july_backfill_cannot_rewrite_april_or_predict_june_correction():
    reports = backfill_example()
    early, late = reports
    april = cutoff(4, 1)
    july = late.timing.available_at
    assert lookup(reports, april) is None
    item = next(row for row in diagnostics() if row["category"] == "财报")
    assert all(value in item["effect"] for value in ("10 亿元", "8 亿元"))
    assert lookup(reports, july - timedelta(microseconds=1)) is None
    assert lookup(reports, july).value_fen == 8 * YI_FEN

    def rebuilt(at):
        return lookup(reversed(reports), at, view=View.REBUILT, known_at=july)

    assert rebuilt(cutoff(3, 20, 23)) is None
    assert rebuilt(cutoff(3, 22, 23)) is None
    assert rebuilt(cutoff(3, 23, 0)) == early
    assert rebuilt(april).value_fen == 10 * YI_FEN
    assert rebuilt(cutoff(6, 10, 23)) == early
    assert rebuilt(cutoff(6, 11, 0)) == late
    assert lookup(reports, april, view=View.REVIEW, known_at=july).value_fen == 8 * YI_FEN
    with pytest.raises(ValueError):
        lookup(reports, april, known_at=july)
    with pytest.raises(ValueError):
        lookup(reports, april, view=View.REBUILT)
    with pytest.raises(ValueError):
        lookup(reports, april, view=View.REBUILT, known_at=cutoff(3, 1))


def test_reconstruction_requires_original_and_publication_evidence():
    first, last = backfill_example()
    july = cutoff(7, 2)
    for partial in ((last,), (replace(first, verified_history=False), last)):
        with pytest.raises(MissingEvidence):
            lookup(partial, cutoff(4, 1), view=View.REBUILT, known_at=july)
        assert lookup(partial, cutoff(4, 1), view=View.REVIEW, known_at=july) == last
    assert lookup([first, last, last, first], july) == last
    withdrawn = replace(last, value_fen=None)
    assert lookup([first, withdrawn], july) == withdrawn
    with pytest.raises(ValueError):
        lookup([first, last, withdrawn], july)
    with pytest.raises(ValueError):
        replace(last, supersedes=None)
    with pytest.raises(ValueError):
        lookup([first, replace(last, source="other")], july)


def test_date_precision_and_source_timezone_are_preserved():
    t = cutoff(9, 30)
    timing = Timing(t.date(), t, t + timedelta(seconds=2))
    assert not timing.visible(cutoff(10, 7, 23))
    assert timing.visible(cutoff(10, 8, 0))
    exact = Timing(t, t, t + timedelta(seconds=2))
    assert exact.disclosed(t.astimezone(UTC))
    assert not exact.visible(t)
    assert exact.visible(t + timedelta(seconds=2))
    with pytest.raises(ValueError):
        Timing(t, t, t.replace(tzinfo=None))
    with pytest.raises(ValueError):
        Timing(t, t + timedelta(seconds=1), t)
    with pytest.raises(ValueError):
        Timing(date(2026, 10, 1), t, t)


def test_financial_batch_is_versioned_queryable_and_matches_profile(tmp_path):
    original, revision = backfill_example()
    first = history.write_batch(tmp_path, [original.record()], period="financial")
    reports = history.demo_batch("financial")
    both = history.write_batch(tmp_path, reports, period="financial")
    assert history.write_batch(tmp_path, reversed(reports), period="financial") == both
    assert history.read_batch(tmp_path, first) == [original.record()]
    facts = [Report.parse(row) for row in history.read_batch(tmp_path, both)]
    chain = [item for item in facts if item.instrument_id == original.instrument_id]
    assert chain == [original, revision]
    assert type(chain[0].timing.published_at) is date
    late = lookup(chain, cutoff(4, 1), view=View.REVIEW, known_at=cutoff(7, 2))
    assert late.supersedes == original.revision

    details = demo.detail("DEMO01", "10:32:59")
    profile = {row["label"]: row["value"] for row in details["financials"]}
    assert profile["披露时间"].endswith("16:15:00")
    assert profile["系统取得"].endswith("16:15:03")
    assert profile["校验可用"].endswith("16:15:08")
    assert "系统取得" in details["events"][0]["description"]
    income = next(r for r in facts if r.instrument_id == "DEMO01" and r.field == "营业收入")
    assert profile["营业收入"] == "12.03 亿元"
    assert income.value_fen == 120_300_000_000
    assert all(type(r.timing.published_at) is datetime for r in facts if r not in chain)


def test_financial_values_and_provenance_validated_before_write(tmp_path):
    initial = backfill_example()[0].record()
    for fields in (
        {"published_at": "2026-07-22"},
        {"received_at": "2026-07-01T10:00:00"},
        {"available_at": "2026-06-30T23:59:59+08:00"},
        {"field": ""},
        {"value_fen": 1.5},
        {"revision": True},
        {"verified_history": 1},
        {"report_date": "2026-03-21"},
        {"supersedes": 3},
    ):
        with pytest.raises(ValueError):
            history.write_batch(tmp_path, [initial | fields], period="financial")
    assert not list(tmp_path.rglob("*.parquet"))
