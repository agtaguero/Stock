"""Independently recompute M12 from the fixed roster, including all exclusions."""

import inspect
import socket
from dataclasses import replace
from datetime import timedelta
from decimal import Decimal
from fractions import Fraction

import pytest

from services.market.p2_coverage import TEAMS, ConfirmedHalt, Report, common_scan
from services.market.p2_market import _CHECK, _fixture, exercise


def test_closed_summary_is_repeatable_and_starts_no_transport(monkeypatch):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("离线实验尝试联网")

    monkeypatch.setattr(socket, "socket", forbidden)
    monkeypatch.setattr(socket, "create_connection", forbidden)
    monkeypatch.setattr(socket, "getaddrinfo", forbidden)
    assert not inspect.signature(exercise).parameters
    expected = {
        "upstreamRequests": 1,
        "subscribers": 6,
        "staleBlocked": True,
        "privateIsolated": True,
        "roster": 100,
        "expected": 98,
        "qualified": 92,
        "coverageBp": 9388,
        "timeouts": 3,
        "conflicts": 1,
        "stale": 2,
        "halts": 2,
        "externalRequests": 0,
    }
    summary = exercise()
    assert summary == expected
    assert {key: type(value) for key, value in summary.items()} == {
        key: type(value) for key, value in expected.items()
    }
    summary.clear()
    assert exercise() == expected


def test_independent_denominator_failure_ledger_order_and_weights():
    roster, reports, halts = _fixture()
    scan = common_scan(roster, reports, halts, as_of=_CHECK)
    ids = {n: f"XSHE/stock/99{n:04d}@2026-12-29" for n in range(1, 101)}
    assert {stock.instrument_id for stock in roster} == set(ids.values())
    assert scan.halts == (ids[1], ids[2])
    bad = {3: "timeout", 4: "timeout", 5: "timeout", 6: "conflict", 7: "stale", 8: "stale"}
    assert dict(scan.coverage.failures) == {ids[n]: reason for n, reason in bad.items()}
    due = set(ids) - {1, 2}
    good = due - bad.keys()
    assert (len(ids), len(due), len(good)) == (100, 98, 92)
    assert scan.coverage.expected == len(due) and scan.coverage.qualified == len(good)
    independently_rounded = (Decimal(len(good) * 100) / len(due)).quantize(Decimal("0.01"))
    assert independently_rounded == scan.coverage.percent == Decimal("93.88")
    assert scan.coverage_bp == int(independently_rounded * 100)
    order = sorted(good, key=lambda n: (-(n // 2), n))
    assert [(row.identity, row.score) for row in scan.selection.ranking] == [
        (ids[n], 1000 + n // 2) for n in order
    ]
    assert dict(scan.selection.benchmark) == dict.fromkeys((ids[n] for n in good), Fraction(1, 92))
    assert scan == common_scan(reversed(roster), reversed(reports * 2), halts * 2, as_of=_CHECK)


def test_private_rows_cannot_fill_a_timeout_or_change_tied_ranking():
    roster, reports, halts = _fixture()
    common = [r for r in reports if r.viewers == TEAMS]
    extras = [r for r in reports if r.viewers != TEAMS]
    assert len(extras) == 2 and all(r.viewers == {"B"} for r in extras)
    ranking = common_scan(roster, common, halts, as_of=_CHECK)
    assert ranking == common_scan(roster, extras + common, halts, as_of=_CHECK)
    assert ranking == common_scan(
        roster,
        common + [replace(r, viewers=frozenset(("A", "B"))) for r in extras],
        halts,
        as_of=_CHECK,
    )
    # Negative control: mislabelling both private rows as shared would leave the
    # aggregate unchanged, yet admit a timeout and disqualify the original leader.
    wrong = common_scan(roster, [replace(r, viewers=TEAMS) for r in reports], halts, as_of=_CHECK)
    assert wrong.coverage_bp == ranking.coverage_bp
    assert wrong.selection.ranking[0].identity == roster[2].instrument_id
    assert ranking.selection.ranking[0].identity == roster[99].instrument_id
    assert dict(wrong.coverage.failures)[roster[99].instrument_id] == "conflict"
    assert dict(ranking.coverage.failures)[roster[2].instrument_id] == "timeout"


def test_only_separate_visible_halts_shrink_the_denominator():
    roster, reports, _ = _fixture()
    stock = roster[8]
    base = next(r.event for r in reports if r.event.instrument_id == stock.instrument_id)
    event = Report(replace(base, suspended=True), TEAMS)
    halt = ConfirmedHalt(stock.instrument_id, _CHECK, TEAMS)
    late_or_private = (
        replace(halt, confirmed_at=_CHECK + timedelta(microseconds=1)),
        replace(halt, confirmed_at=_CHECK - timedelta(days=1)),
        replace(halt, viewers=frozenset(("A",))),
        replace(halt, instrument_id=roster[0].instrument_id),
    )
    scan = common_scan([stock], [event], late_or_private, as_of=_CHECK)
    assert scan.coverage.expected == 1 and scan.coverage_bp == 0
    assert scan.coverage.failures == ((stock.instrument_id, "suspended"),)
    assert not scan.halts and not scan.selection.ranking
    confirmed = common_scan([stock], [event], [halt], as_of=_CHECK)
    assert confirmed.coverage.expected == 0 and confirmed.coverage_bp is None
    assert confirmed.halts == (stock.instrument_id,)
    assert common_scan([], [], [], as_of=_CHECK).coverage_bp is None
    with pytest.raises(ValueError):
        common_scan([stock, stock], [], [], as_of=_CHECK)


def test_source_freshness_cutoff_and_duplicate_revision_conflict():
    roster, reports, _ = _fixture()
    stock = roster[8]
    base = next(r.event for r in reports if r.event.instrument_id == stock.instrument_id)

    def inspect_one(*events):
        return common_scan([stock], [Report(event, TEAMS) for event in events], [], as_of=_CHECK)

    edge = replace(base, event_at=_CHECK - timedelta(seconds=30))
    assert inspect_one(edge, edge).coverage_bp == 10_000
    original = replace(base, received_at=_CHECK - timedelta(seconds=1))
    assert inspect_one(base, original).selection.ranking[0].received_at == original.received_at
    cases = {
        "stale": replace(edge, event_at=_CHECK - timedelta(seconds=31)),
        "timeout": replace(base, received_at=_CHECK + timedelta(microseconds=1)),
        "unknown": replace(base, suspended=None),
        "missing_time": replace(base, event_at=None),
        "backfill": replace(base, backfill=True),
    }
    for reason, event in cases.items():
        scan = inspect_one(event)
        assert scan.coverage.failures == ((stock.instrument_id, reason),)
        assert scan.coverage_bp == 0 and not scan.selection.ranking
    assert inspect_one(base, replace(base, price_fen=500)).coverage.failures == (
        (stock.instrument_id, "conflict"),
    )
