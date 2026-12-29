import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from pydantic import ValidationError

from .market_sampling import Check, Plan, Reading, audit, summarize

FIXTURES = Path(__file__).with_name("fixtures")
START = datetime.fromisoformat("2026-12-29T10:33:00+08:00")


def plan(**changes):
    return Plan(
        **{
            "market": "DEMO",
            "purpose": "price",
            "basis": "quote",
            "start": START,
            "checks": 1,
            "roster": ["A"],
            "phase": "morning",
            "upstream": "LOCAL",
            "product": "DEMO",
            "config": "demo.v1",
            **changes,
        }
    )


def tick(at=START, age=5000, symbol="A", **changes):
    event = at - timedelta(milliseconds=age)
    return Reading(
        **{
            "symbol": symbol,
            "status": "ok",
            "source": event,
            "received": event,
            "available": at,
            **changes,
        }
    )


def point(*values, index=0, at=START, scan_ms=None):
    return Check(index=index, at=at, scan_ms=scan_ms, readings=list(values))


def test_offline_demo_keeps_failures_and_age_of_old_quote():
    p = Plan.model_validate_json((FIXTURES / "plan.json").read_text())
    rows = (FIXTURES / "observations.jsonl").read_text().splitlines()
    result = audit(p, rows)
    assert result["excluded_halt_points"] == 3
    assert result["expected"] == 6 and result["qualified"] == 1
    assert result["coverage_pct"] == 16.66667
    assert result["failures"] == {"conflict": 1, "stale": 1, "timeout": 1, "missed_round": 2}
    assert result["at_receipt"]["p95_ms"] == 100
    assert result["receipt_to_available"]["p95_ms"] == 80
    assert result["available_to_use"]["p95_ms"] == 6820
    assert result["at_use"]["p95_ms"] == 7000
    assert result["numeric_target_met"] is False
    assert not result["approved"] and not result["trading_days_credited"]
    for edit in ({"config": "new"}, {"roster": ["X"]}, {"basis": "trade"}):
        with pytest.raises(ValueError):
            audit(p.model_copy(update=edit), rows)
    with pytest.raises(ValueError):
        audit(p, rows[1:])
    with pytest.raises(ValueError):
        audit(
            p,
            [
                rows[0],
                json.dumps(
                    {"index": 0, "at": p.start.isoformat(), "readings": [], "unexpected": 1}
                ),
            ],
        )


def test_missing_halts_and_failure_denominator():
    assert summarize(plan(independent_halts=["A"]), [])["numeric_target_met"] is None
    report = summarize(
        plan(checks=3, roster=["A", "B", "C"]),
        [
            point(
                Reading(symbol="B", status="suspended"),
                tick(symbol="A", status="unlicensed"),
                at=START + timedelta(seconds=1),
                index=1,
            )
        ],
    )
    assert report["expected"] == 9 and report["missing_checks"] == 2
    assert report["failures"] == {
        "missed_round": 6,
        "unlicensed": 1,
        "suspended": 1,
        "uncovered": 1,
    }
    assert report["coverage_pct"] == 0
    assert report["at_use"]["p95_ms"] is None
    assert report["numeric_target_met"] is False


def test_clocks_do_not_launder_future_or_malformed_quotes():
    for change in [
        {"source": None},
        {"received": None},
        {"available": None},
        {"source": START - timedelta(days=1)},
        {"available": START + timedelta(milliseconds=1)},
        {"received": START - timedelta(seconds=6)},
        {"source": START.astimezone(UTC)},
        {"source": START.replace(tzinfo=None)},
        {"received": START - timedelta(microseconds=1)},
    ]:
        assert summarize(plan(), [point(tick(**change))])["failures"] == {"bad_clock": 1}
    for changes in (
        {"start": START.astimezone(UTC)},
        {"checks": 0},
        {"roster": ["A", "A"]},
        {"independent_halts": ["B"]},
        {"basis": "book"},
        {"purpose": "depth"},
        {"start": START.replace(hour=23, minute=59, second=59), "checks": 2},
    ):
        with pytest.raises(ValidationError):
            plan(**changes)
    for points in [
        [point(at=START.astimezone(UTC))],
        [point(at=START + timedelta(milliseconds=1))],
        [point(), point()],
        [point(index=1)],
        [point(tick(), tick())],
        [point(tick(symbol="B"))],
        [point(scan_ms=123)],
    ]:
        with pytest.raises(ValueError):
            summarize(plan(), points)


def test_depth_needs_its_own_complete_current_book():
    p = plan(purpose="depth", basis="book")
    for book in ["one_sided", "partial", "invalid", "unknown"]:
        assert summarize(p, [point(tick(age=100, book=book))])["failures"] == {"incomplete_book": 1}
    assert summarize(p, [point(tick(age=3001, book="five"))])["failures"] == {"stale": 1}
    passed = summarize(p, [point(tick(age=3000, book="five"))])
    assert passed["books"] == {"five": 1}
    assert passed["numeric_target_met"] and not passed["approved"]


def test_scan_needs_both_complete_timing_and_valid_quotes():
    p = plan(purpose="scan", roster=["A", "B"])

    def run(ms, age):
        return summarize(p, [point(tick(age=age), tick(symbol="B", age=1000), scan_ms=ms)])

    assert run(30000, 30000)["numeric_target_met"]
    assert run(30000, 30000)["scan_source_span"]["p95_ms"] == 29000
    assert not run(None, 100)["numeric_target_met"]
    assert not run(30001, 100)["numeric_target_met"]
    assert not run(1000, 30001)["numeric_target_met"]


def test_exact_watch_percentile_and_coverage_are_separate():
    p = plan(purpose="watch", checks=100)

    def run(valid, timely):
        return summarize(
            p,
            (
                point(tick(p.at(i), age=(10000 if i < timely else 10001)), at=p.at(i), index=i)
                for i in range(valid)
            ),
        )

    assert run(100, 95)["numeric_target_met"]
    assert run(99, 95)["numeric_target_met"]
    assert not run(100, 94)["numeric_target_met"]
    assert not run(98, 98)["numeric_target_met"]
