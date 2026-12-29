"""0.3 independent cross-check. Value shares in raw prices, never call quant factors."""

from dataclasses import replace
from datetime import date, datetime, time, timedelta
from fractions import Fraction
from itertools import pairwise

import pytest

from services.market.adjustments import ShareChange, comparable_closes
from services.market.fundamentals import Timing, backfill_example, lookup
from services.market.history import read_batch, write_batch
from services.market.instruments import SHANGHAI, Instrument

DAYS = (date(2026, 3, 30), date(2026, 3, 31), date(2026, 4, 1))
OLD = Instrument("XSHE", "stock", "000001", date(2025, 1, 2), date(2026, 7, 1))
NEW = Instrument("XSHE", "stock", "000001", date(2026, 8, 3))


def at(day, hour):
    return datetime.combine(day, time(hour), SHANGHAI)


CUTOFF = at(DAYS[-1], 16)
FIRST = at(DAYS[0], 16)
ACTION = ShareChange(
    OLD.instrument_id,
    at(DAYS[1], 9),
    1,
    2,
    Timing(at(DAYS[0], 10), at(DAYS[0], 11), at(DAYS[0], 12)),
)


def daily(day, fen, **changes):
    close = at(day, 15).isoformat()
    return (
        dict(
            instrument_id=OLD.instrument_id,
            session_date=str(day),
            open_fen=fen,
            high_fen=fen,
            low_fen=fen,
            close_fen=fen,
            volume_shares=100,
            amount_fen=fen * 100,
            revision=1,
            quality="ok",
            published_at=close,
            received_at=close,
            available_at=close,
        )
        | changes
    )


def prices():
    return [daily(day, fen) for day, fen in zip(DAYS, (2000, 1100, 1200), strict=True)]


def test_split_valuation_independent_returns_and_population_deviation():
    raw = prices()
    base = comparable_closes([OLD], DAYS, raw, [ACTION, ACTION], as_of=CUTOFF)
    assert [p.raw_fen for p in base] == [2000, 1100, 1200]
    assert [p.comparable_fen for p in base] == [1000, 1100, 1200]
    assert sum(p.comparable_fen for p in base) / 3 == 1100
    shares = [100 * p.shares_per_initial_share for p in base]
    assert shares == [100, 200, 200]
    values = [s * p.raw_fen / 100 for s, p in zip(shares, base, strict=True)]
    assert values == [2000, 2200, 2400]
    gains = [b / a - 1 for a, b in pairwise(values)]
    assert gains == [Fraction(1, 10), Fraction(1, 11)]
    assert values[-1] / values[0] - 1 == Fraction(1, 5)
    assert abs(gains[1] - gains[0]) / 2 == Fraction(1, 220)
    first = comparable_closes([OLD], DAYS[:1], raw, [ACTION], as_of=FIRST)
    assert first[0].raw_fen == first[0].comparable_fen == 2000
    assert first[0].shares_per_initial_share == 1


def test_immutable_historical_roster_and_future_versions(tmp_path):
    raw = prices()
    frozen_members = (OLD, NEW)
    first = write_batch(tmp_path, raw)
    before = comparable_closes(
        frozen_members, DAYS, read_batch(tmp_path, first), [ACTION], as_of=CUTOFF
    )
    assert all(p.instrument_id == OLD.instrument_id for p in before)
    # Today's directory has lost the old listing and now reuses the code.
    contemporary = [i for i in frozen_members if i.active_on(date(2026, 12, 29))]
    assert contemporary == [NEW] and NEW.instrument_id != OLD.instrument_id
    future = date(2026, 4, 2)
    late = at(future, 17).isoformat()
    revised = daily(DAYS[-1], 1300, received_at=late, available_at=late, revision=2)
    second = write_batch(tmp_path, [revised, daily(future, 3200)])
    changed = read_batch(tmp_path, second) + read_batch(tmp_path, first)
    later_action = replace(ACTION, effective_at=at(future, 9))
    after = comparable_closes(frozen_members, DAYS, changed, [ACTION, later_action], as_of=CUTOFF)
    assert after == before
    assert lookup(backfill_example(), CUTOFF) is None
    assert read_batch(tmp_path, first) == raw
    updated = comparable_closes(
        frozen_members, DAYS, changed, [ACTION, later_action], as_of=at(future, 18)
    )
    assert updated[-1].raw_fen == 1300 and updated[-1].revision == 2
    assert updated[0].comparable_fen == 1000  # final reference is still April 1


def test_unknown_conflict_and_late_actions_do_not_manufacture_prices():
    raw = prices()
    raw[0]["quality"] = "conflict"
    del raw[1]
    base = comparable_closes([OLD], DAYS, raw, [ACTION], as_of=CUTOFF)
    assert [r.quality for r in base] == ["conflict", "missing_price", "ok"]
    assert [r.comparable_fen for r in base] == [None, None, 1200]
    assert base[-1].shares_per_initial_share == 2
    late = replace(
        ACTION, timing=replace(ACTION.timing, available_at=CUTOFF + timedelta(seconds=1))
    )
    series = comparable_closes([OLD], DAYS, prices(), [late], as_of=CUTOFF)
    assert series[0].comparable_fen == 2000 and series[-1].shares_per_initial_share == 1
    with pytest.raises(ValueError):
        comparable_closes([OLD], DAYS, prices(), [ACTION, replace(ACTION, after=3)], as_of=CUTOFF)
    with pytest.raises(ValueError):
        comparable_closes([OLD], DAYS, [*prices(), daily(DAYS[0], 2200)], [], as_of=CUTOFF)
    with pytest.raises(ValueError):
        comparable_closes([OLD], DAYS, raw, [], as_of=FIRST)
    with pytest.raises(ValueError):
        replace(ACTION, after=0)
