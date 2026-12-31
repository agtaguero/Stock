"""Fixed-clock source replays for 0.4 and M02–M05."""

from dataclasses import replace
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from hypothesis import given
from hypothesis import strategies as st

from services.market.demo import detail
from services.market.diagnostics import diagnostics
from services.market.instruments import (
    DEMO_DAY,
    Instrument,
    Phase,
    minute_gaps,
    next_session,
    phase,
)
from services.market.quality import Book, Kind, Level, Observation, Quantity, QuoteStream, coverage

STOCK = Instrument("XSHE", "stock", "000001", date(2025, 1, 6))
INDEX = Instrument("XSHG", "index", "000001", STOCK.listed)
LOTS = Quantity(3, "手", 100)
BID = Level(1000, LOTS)
ASK = Level(1001, Quantity(300, "股"))


def stamp(at: str) -> datetime:
    return datetime.fromisoformat(f"{DEMO_DAY}T{at}+08:00")


def observation(at="10:00:00", source="A", price=1000, shares=1200, **extra):
    ts = stamp(at)
    event = Observation(
        instrument_id=STOCK.instrument_id,
        source=source,
        event_id=at,
        event_at=ts,
        published_at=ts,
        received_at=ts,
        price_fen=price,
        suspended=False,
        cumulative=Quantity(shares, "股"),
        book=Book((BID,), (ASK,)),
    )
    return replace(event, **extra)


def test_data_centre_reports_actual_replay_exclusions():
    review = diagnostics()
    assert all(item.keys() == {"category", "title", "reason", "effect"} for item in review)
    assert {item["category"] for item in review} >= {
        "授权",
        "报价",
        "盘口",
        "时钟",
        "交易阶段",
        "来源",
        "订阅",
    }
    assert all(
        value in str(review)
        for value in ("10.00", "10.10", "10:32", "238", "0 天", "DEMO06", "10:00:00")
    )
    assert diagnostics() == review


def test_listing_id_active_period_source_units_and_reset():
    assert STOCK.instrument_id != INDEX.instrument_id
    replacement = replace(STOCK, listed=date(2026, 12, 28))
    assert replacement.instrument_id != STOCK.instrument_id
    with pytest.raises(ValueError):
        QuoteStream(replace(STOCK, delisted=DEMO_DAY), DEMO_DAY)
    with pytest.raises(ValueError):
        replace(STOCK, delisted=STOCK.listed)
    assert (LOTS.raw, LOTS.unit, LOTS.shares_per_lot, LOTS.shares) == (3, "手", 100, 300)
    assert LOTS.shares == ASK.size.shares
    for unknown in (Quantity(3, "?"), Quantity(3, "手"), Quantity(-1, "股"), Quantity(True, "股")):
        assert unknown.shares is None
    stream = QuoteStream(STOCK, DEMO_DAY)
    index = QuoteStream(INDEX, DEMO_DAY)
    event = observation()
    now = event.received_at
    assert index.accept(event, now).quality == "wrong_identity"
    assert index.accept(replace(event, instrument_id=INDEX.instrument_id), now).quality == "ok"
    initial = stream.accept(event, now)
    assert initial.interval_shares is None
    assert initial.event.cumulative.shares == 1200
    assert initial.offered == (ASK,)
    for at, source, shares, delta in [
        ("10:00:01", "A", 1500, 300),
        ("10:00:02", "B", 4000, None),
        ("10:00:03", "B", 4200, 200),
        ("10:00:04", "B", 100, None),
        ("10:00:05", "B", 150, 50),
    ]:
        result = stream.accept(observation(at, source, shares=shares), stamp(at))
        assert result.interval_shares == delta
    missing = observation("10:00:06", "B", cumulative=Quantity(5, "?"))
    isolated = stream.accept(missing, missing.received_at)
    assert isolated.interval_shares is None and isolated.strict_price_fen == 1000


def test_bad_time_replay_and_clock_recovery_do_not_rejuvenate_old_event():
    stream = QuoteStream(STOCK, DEMO_DAY)
    first = observation()
    now = first.received_at
    stream.accept(first, now)
    later = now + timedelta(seconds=1)
    for bad, reason in (
        (replace(first, event_at=now - timedelta(days=1)), "wrong_session"),
        (observation("10:00:02"), "invalid_time"),
        (replace(first, event_at=None), "missing_time"),
        (replace(first, event_at=now.replace(tzinfo=None)), "invalid_time"),
        (replace(first, received_at=later), "duplicate"),
        (observation("09:59:58"), "out_of_order"),
        (observation("10:00:01", backfill=True), "backfill"),
    ):
        assert stream.accept(bad, later).quality == reason
        assert stream.usable is first
        assert stream.latest.received_at == now
    next_tick = observation("10:00:01", shares=3600)
    assert stream.accept(next_tick, later, clock_ok=False).quality == "clock_untrusted"
    assert stream.latest is first and stream.usable is None
    assert stream.accept(first, later).quality == "duplicate"
    assert stream.usable is None
    assert stream.accept(next_tick, later).interval_shares is None
    assert stream.usable is next_tick


def test_source_age_limits_independent_of_receipt_or_retransmission():
    stream = QuoteStream(STOCK, DEMO_DAY)
    first = observation(received_at=stamp("10:00:03"))
    assert stream.accept(first, stamp("10:00:04")).quality == "ok"
    age = timedelta(seconds=5)
    assert stream.recent(stamp("10:00:03"), max_age=age) is None
    assert stream.recent(stamp("10:00:05"), max_age=age) is first
    assert stream.accept(first, stamp("10:00:06")).quality == "duplicate"
    assert stream.recent(stamp("10:00:06"), max_age=age) is None
    assert stream.recent(stamp("10:00:06"), max_age=timedelta(seconds=30)) is first
    assert stream.accept(observation("10:00:01"), stamp("10:00:32")).quality == "stale"
    assert stream.recent(stamp("11:30:00"), max_age=timedelta(hours=2)) is None


def test_effective_coverage_counts_missing_stale_conflict_and_timeout():
    names = [f"fixture-{i}" for i in range(100)]
    statuses = dict.fromkeys(names[:92], "ok")
    statuses.update(dict.fromkeys(names[92:95], "timeout"))
    statuses[names[95]] = "conflict"
    statuses.update(dict.fromkeys(names[96:98], "stale"))
    statuses["extra-approved-for-one-team"] = "ok"
    actual = coverage(names, statuses, confirmed_suspended=names[98:])
    assert (actual.roster, actual.expected, actual.qualified) == (100, 98, 92)
    assert actual.percent == Decimal("93.88")
    assert dict(actual.failures) == {k: statuses[k] for k in names[92:98]}
    statuses[names[98]] = "suspended"  # lacks independent confirmation
    unknown = coverage(names, statuses)
    assert unknown.expected == 100 and unknown.qualified == 92
    assert dict(unknown.failures)[names[99]] == "uncovered"
    assert coverage([], {}).percent is None


def test_incomparable_and_conflict_do_not_take_last_writer_or_merge_book():
    stream = QuoteStream(STOCK, DEMO_DAY)
    first = observation()
    stream.accept(first, first.received_at)
    other = observation(source="B", price=1010)
    for terms in (
        dict(precision="millisecond"),
        dict(unit="元"),
        dict(basis="adjusted"),
        dict(tick_fen=5),
    ):
        result = stream.accept(replace(other, **terms), other.received_at)
        assert result.quality == "incomparable" and not stream.conflicts
    conflict = stream.accept(other, other.received_at)
    assert conflict.quality == "conflict" and conflict.strict_price_fen is None
    assert stream.conflicts == [(first, other)]
    assert stream.latest is first and stream.usable is None
    assert stream.accept(other, other.received_at).quality == "duplicate"
    next_tick = observation("10:00:01", "B", 1010, book=None)
    result = stream.accept(next_tick, next_tick.received_at)
    assert result.strict_price_fen == 1010 and stream.usable is next_tick
    assert result.offered == () and result.interval_shares is None


@pytest.mark.parametrize(
    ("book", "expected"),
    [
        (Book((), ()), "empty"),
        (Book((ASK,), (BID,)), "crossed"),
        (Book((ASK, BID), (ASK, BID)), "unordered"),
        (Book((BID,), ()), "no_ask"),
        (Book((), (ASK,)), "no_bid"),
        (Book((BID,), (Level(1001, Quantity(3, "?")),)), "invalid_level"),
    ],
)
def test_price_independent_of_invalid_or_one_sided_book(book, expected):
    tick = observation(book=book)
    result = QuoteStream(STOCK, DEMO_DAY).accept(tick, tick.received_at)
    assert result.strict_price_fen == 1000 and result.book_quality == expected
    assert result.offered == ()


def test_missing_name_is_independent_from_status_and_missing_price():
    stream = QuoteStream(STOCK, DEMO_DAY)
    tick = observation(name=None)
    assert stream.accept(tick, tick.received_at).strict_price_fen == 1000
    assert tick.status == "normal"
    for status, expected in ((False, "missing_price"), (None, "unknown"), (True, "suspended")):
        event = observation("10:00:01", price=None, suspended=status)
        result = stream.accept(event, event.received_at)
        assert result.quality == expected and result.strict_price_fen is None
    assert stream.usable is None


def test_auction_open_lunch_close_and_after_hours_heartbeat():
    assert phase(stamp("09:14:59")) == Phase.PRE_OPEN
    assert phase(stamp("11:30:00")) == Phase.LUNCH
    assert phase(stamp("13:00:00")) == Phase.CONTINUOUS
    assert phase(stamp("14:57:00")) == Phase.CLOSE_AUCTION
    assert phase(stamp("15:00:00")) == Phase.AFTER
    assert phase(stamp("15:00:00") - timedelta(days=2)) == Phase.CLOSED
    assert next_session(date(2026, 9, 30)) == date(2026, 10, 8)
    assert next_session(date(2026, 12, 31)) == date(2027, 1, 4)
    assert phase(datetime.fromisoformat("2027-01-01T09:30:00+08:00")) == Phase.CLOSED
    assert phase(datetime.fromisoformat("2027-01-04T01:30:00Z")) == Phase.CONTINUOUS
    with pytest.raises(ValueError, match="日历"):
        next_session(date(2027, 12, 31))
    stream = QuoteStream(STOCK, DEMO_DAY)
    for at, kind, expected in (
        ("09:15:00", Kind.REFERENCE, "ok"),
        ("09:25:00", Kind.OPEN, "ok"),
        ("09:28:00", Kind.TRADE, "wrong_phase"),
        ("09:30:00", Kind.TRADE, "ok"),
        ("11:30:00", Kind.TRADE, "wrong_phase"),
        ("14:57:00", Kind.REFERENCE, "ok"),
        ("14:59:59", Kind.TRADE, "wrong_phase"),
        ("15:00:00", Kind.CLOSE, "ok"),
        ("15:02:00", Kind.TRADE, "wrong_phase"),
    ):
        event = observation(at, kind=kind)
        result = stream.accept(event, event.received_at)
        assert result.quality == expected
        if kind == Kind.REFERENCE:
            assert result.strict_price_fen is None
            assert stream.reference == event
    close = stream.latest
    heartbeat = replace(
        close, event_id="poll", published_at=stamp("16:04:02"), received_at=stamp("16:04:02")
    )
    assert stream.accept(heartbeat, heartbeat.received_at).quality == "duplicate"
    assert stream.usable is close
    daily = replace(heartbeat, source="daily", price_fen=1010)
    decision = stream.accept(daily, stamp("16:04:03"))
    assert decision.quality == "conflict" and decision.strict_price_fen is None
    assert stream.conflicts == [(close, daily)] and stream.usable is None


def test_gaps_detected_without_manufacturing_lunch_or_auction_trades():
    series = detail("DEMO01", "17:20:00")["bars"]
    labels = [b["time"][11:] for b in series]
    assert len(labels) == 238
    assert not minute_gaps(labels, as_of=stamp("15:00:00"))
    assert not minute_gaps(labels[:120], as_of=stamp("12:55:00"))
    assert not minute_gaps(labels[:-1], as_of=stamp("14:59:59"))
    assert not minute_gaps(labels[:62], as_of=stamp("10:32:59"))
    del labels[62]
    assert minute_gaps(labels, as_of=stamp("15:00:00")) == ("10:32:00",)
    for extra in ["12:01:00", labels[-1], "14:58:00"]:
        with pytest.raises(ValueError):
            minute_gaps([*labels, extra], as_of=stamp("15:00:00"))


@given(st.integers(1, 100_000), st.integers(0, 100_000))
def test_new_upstream_counter_never_compared_to_previous_source(start, next_value):
    stream = QuoteStream(STOCK, DEMO_DAY)
    first = observation(shares=start)
    stream.accept(first, first.received_at)
    event = observation("10:00:01", "B", shares=next_value)
    assert stream.accept(event, event.received_at).interval_shares is None
