"""M06 response scripts. All times are fixed and no transport is involved."""

from dataclasses import replace
from datetime import datetime, timedelta

import pytest

from services.market.instruments import DEMO_DAY, SHANGHAI, Instrument
from services.market.providers import Demand, Failure, SourcePool, Tier, Upstream, allocate
from services.market.quality import Observation, Quantity, QuoteStream

START = datetime(2026, 12, 29, 10, tzinfo=SHANGHAI)
EXPIRES = START + timedelta(hours=5)
PRIMARY = Upstream("A", ("A-1", "A-2"), EXPIRES, timedelta(seconds=1))
BACKUP = Upstream("B", ("B-1",), EXPIRES, timedelta(seconds=1))
STOCK = Instrument("XSHE", "stock", "000001", DEMO_DAY)


def ts(second):
    return START + timedelta(seconds=second)


def event(source, second, shares=1500):
    return Observation(
        instrument_id=STOCK.instrument_id,
        source=source,
        event_id=str(second),
        event_at=ts(second),
        published_at=ts(second),
        received_at=ts(second),
        price_fen=1000 + second,
        suspended=False,
        cumulative=Quantity(shares, "股"),
    )


def pool(*sources):
    return SourcePool(QuoteStream(STOCK, DEMO_DAY), sources or (PRIMARY, BACKUP), START)


def test_two_wrappers_share_quota_backup_and_restore_without_retrigger():
    router = pool()
    first = event("A", 0)
    assert router.replay("A-1", ts(0), first).strict_price_fen == 1000
    assert router.replay("A-2", ts(0), first) == "throttled"
    assert router.replay("B-1", ts(0), event("B", 0)) == "standby"
    limited = router.replay("A-1", ts(1), Failure.RATE_LIMIT, retry_after=timedelta(seconds=20))
    assert limited == "rate_limit"
    assert router.active == "B" and router.stream.usable is None
    assert router.replay("A-2", ts(1), first) == "throttled"
    tick = event("B", 2, shares=9000)
    assert router.replay("B-1", ts(2), tick).interval_shares is None
    assert router.replay("B-1", ts(3), Failure.TIMEOUT) == "timeout"
    assert router.active is None and router.stream.usable is None
    assert router.stream.latest == tick and router.stream.latest.event_at == ts(2)
    # Restored quotes start a fresh baseline. Backfill cannot act as a probe.
    assert router.replay("B-1", ts(4), event("B", 4)) == "throttled"
    result = router.replay("B-1", ts(5), replace(event("B", 4), backfill=True))
    assert result.quality == "backfill" and router.stream.usable is None
    assert router.replay("B-1", ts(6), event("B", 6)) == "probing"
    assert router.replay("B-1", ts(15), event("B", 15)) == "throttled"
    assert router.replay("B-1", ts(16), event("B", 16, 9500)).interval_shares is None
    assert router.replay("B-1", ts(17), event("B", 17, 9700)).interval_shares == 200
    assert router.replay("A-2", ts(20), event("A", 20)) == "throttled"
    assert router.replay("A-2", ts(21), event("A", 21)) == "probing"
    assert router.replay("A-1", ts(31), event("A", 31)).interval_shares is None
    assert router.active == "A"
    assert [s.current for s in router.switches] == ["A", "B", None, "B", "A"]
    assert [s.reason for s in router.switches] == [
        "start",
        "rate_limit",
        "timeout",
        "recovered",
        "recovered",
    ]
    offline = router.switches[2]
    assert offline.previous == "B" and offline.last_trusted == ts(2)
    assert (offline.start, offline.end) == (ts(3), ts(16))


@pytest.mark.parametrize("failure", [Failure.DENIED, Failure.EXPIRED, Failure.SCHEMA])
def test_hard_stop_reverify_and_two_consecutive_good_probes(failure):
    router = pool()
    assert router.replay("A-1", START, failure) == failure.value
    assert router.replay("A-2", ts(300), event("A", 300)) == failure.value
    assert router.active == "B"
    with pytest.raises(ValueError):
        router.reverify("A", ts(301), expires_at=ts(301))
    router.reverify("A", ts(302), expires_at=EXPIRES)
    assert router.replay("A-1", ts(302), event("A", 300)) == "probe_rejected"
    assert router.replay("A-2", ts(312), event("A", 312)) == "probing"
    assert router.replay("A-1", ts(322), event("A", 312)) == "probe_rejected"
    assert router.replay("A-2", ts(332), event("A", 332)) == "probing"
    assert router.active == "B"
    assert router.replay("A-2", ts(342), event("A", 342)).strict_price_fen == 1342
    assert router.active == "A"


def test_six_pending_securities_share_five_slots_in_team_order():
    requests = [
        Demand(symbol, team, Tier.PENDING_ORDER)
        for team, group in (("A", "135"), ("B", "246"))
        for symbol in group
    ]
    assert allocate(requests, 5).covered == tuple("12345")
    assert allocate(requests, 5).uncovered == ("6",)
    expanded = [
        Demand("4", "C", Tier.RISK),
        Demand("0", "A", Tier.WATCH),
        Demand("7", "B", Tier.BACKFILL),
        *requests,
        Demand("2", "A", Tier.WATCH),
        Demand("2", "A", Tier.PENDING_ORDER),
    ]
    assert allocate(expanded, 6).covered == tuple("412365")
    assert allocate(expanded, 6).uncovered == ("0", "7")
    assert allocate(expanded, 0).covered == ()
    assert allocate([], 5).uncovered == ()
    with pytest.raises(ValueError):
        allocate(requests, -1)


def test_stale_standby_response_does_not_reanimate_a_fresh_stream():
    router = pool()
    first = event("A", 0)
    router.replay("A-1", START, first)
    router.replay("A-1", ts(5), Failure.TIMEOUT)
    assert router.replay("B-1", ts(6), event("B", 4)).quality == "stale"
    assert router.stream.usable is None and router.stream.latest is first
    assert router.replay("B-1", ts(7), event("B", 7)).interval_shares is None


def test_no_approved_source_cannot_inherit_a_previous_stream():
    stream = QuoteStream(STOCK, DEMO_DAY)
    initial = event("A", 0)
    stream.accept(initial, START)
    pool = SourcePool(stream, [replace(PRIMARY, expires_at=START)], START)
    assert pool.active is None and pool.current(START) is None
    assert stream.latest is initial and stream.usable is None
    active = SourcePool(stream, [replace(PRIMARY, expires_at=ts(3))], ts(1))
    fresh = event("A", 1)
    active.replay("A-1", ts(1), fresh)
    assert active.current(ts(2)) is fresh
    assert active.current(ts(3)) is None
    assert active.active is None and stream.usable is None


def test_server_backoff_capped_but_retry_after_never_shortened():
    router = pool(PRIMARY)
    seconds = 0
    for wait in [2, 4, 8, 16, 32, 60, 60]:
        assert router.replay("A-1", ts(seconds), Failure.SERVER) == "server"
        seconds += wait
        assert router.replay("A-2", ts(seconds - 1), event("A", seconds - 1)) == "throttled"
    router.replay("A-2", ts(seconds), Failure.RATE_LIMIT, retry_after=timedelta(seconds=180))
    assert router.replay("A-1", ts(seconds + 179), event("A", seconds + 179)) == "throttled"
    assert router.replay("A-1", ts(seconds + 180), event("A", seconds + 180)) == "probing"


def test_expiry_check_before_consuming_response_and_adapter_identity():
    router = pool(replace(PRIMARY, expires_at=ts(2)), BACKUP)
    router.replay("A-1", ts(0), event("A", 0))
    assert router.replay("A-1", ts(2), event("A", 2)) == "expired"
    assert router.active == "B" and router.stream.usable is None
    assert router.replay("B-1", ts(3), event("A", 3)) == "schema"
    assert router.active is None
    with pytest.raises(ValueError):
        router.replay("B-1", ts(2), event("B", 2))
    with pytest.raises(ValueError):
        pool(PRIMARY, replace(PRIMARY, adapters=("A-3",)))
    with pytest.raises(ValueError):
        pool(PRIMARY, replace(BACKUP, adapters=("A-1",)))
