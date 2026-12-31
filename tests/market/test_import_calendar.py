"""Calendar checks on file rows. No exchange connection or rolling API request."""

from datetime import date, datetime, timedelta

import pytest

from services.market.import_calendar import FIRST_YEAR, LAST_YEAR, session_number
from services.market.imports import DailyImportError, parse_daily
from services.market.instruments import SHANGHAI, is_session, next_session

NOW = datetime(2026, 12, 29, 16, tzinfo=SHANGHAI)


def test_numbered_sessions_are_contiguous_and_match_our_bounded_demo_calendar():
    expected = {
        2005: 242,
        2006: 241,
        2007: 242,
        2008: 246,
        2009: 244,
        2010: 242,
        2011: 244,
        2012: 243,
        2013: 238,
        2014: 245,
        2015: 244,
        2016: 244,
        2017: 244,
        2018: 243,
        2019: 244,
        2020: 243,
        2021: 243,
        2022: 242,
        2023: 242,
        2024: 242,
        2025: 243,
        2026: 242,
        2027: 243,
    }
    assert set(expected) == set(range(FIRST_YEAR, LAST_YEAR + 1))
    next_rank = 1
    for year, count in expected.items():
        day = date(year, 1, 1)
        observed = 0
        while day.year == year:
            rank = session_number(day)
            assert rank is not None
            if year in (2025, 2026, 2027):
                assert bool(rank) == is_session(day)
            if rank:
                assert day.weekday() < 5 and rank == next_rank
                next_rank += 1
                observed += 1
            day += timedelta(days=1)
        assert observed == count


@pytest.mark.parametrize(
    ("last", "closure", "reopen"),
    [
        ("2005-02-04", "2005-02-07", "2005-02-16"),
        ("2007-12-28", "2007-12-31", "2008-01-02"),
        ("2015-09-02", "2015-09-04", "2015-09-07"),
        ("2018-12-28", "2018-12-31", "2019-01-02"),
        ("2019-04-30", "2019-05-03", "2019-05-06"),
        ("2020-01-23", "2020-01-31", "2020-02-03"),
        ("2024-02-08", "2024-02-09", "2024-02-19"),
        ("2025-09-30", "2025-10-07", "2025-10-09"),
        ("2026-12-31", "2027-01-01", "2027-01-04"),
        ("2027-02-04", "2027-02-05", "2027-02-15"),
    ],
)
def test_cross_year_closures_and_special_announcements(last, closure, reopen):
    before, during, after = [
        session_number(date.fromisoformat(value)) for value in (last, closure, reopen)
    ]
    assert before and after == before + 1 and during == 0


def _csv(*pairs: tuple[str, str]) -> bytes:
    header = "exchange,code,trade_date,open,high,low,close,volume_shares"
    return "\n".join([header] + [f"SZ,{symbol},{day},9,9,9,9,1" for symbol, day in pairs]).encode()


def test_only_known_session_gaps_within_one_symbol_are_reported():
    first = ("000001", "2019-04-30")
    last = ("000001", "2019-05-07")
    data = _csv(last, ("000002", "20261228"), first, ("000002", "20261224"), last)
    batch = parse_daily(data, now=NOW)
    assert batch.duplicates == 1 and len(batch.rows) == 4
    assert any("缺 2 个交易日" in note for note in batch.warnings)
    with pytest.raises(DailyImportError, match="休市"):
        parse_daily(_csv(first, ("000001", "2019-05-02"), last), now=NOW)


def test_pre_calendar_dates_never_invent_holidays_or_a_zero_gap():
    assert session_number(date(2004, 12, 31)) is None
    batch = parse_daily(_csv(("000001", "20041231"), ("000001", "20050106")), now=NOW)
    assert any("缺口待核" in note for note in batch.warnings)
    assert not any("个交易日" in note for note in batch.warnings)


def test_suspension_explains_one_date_without_producing_a_synthetic_candle():
    header = "date,code,open,high,low,close,preclose,volume,amount,adjustflag,tradestatus"
    earlier = "2026-12-25,sh.600000,10,10,10,10,10,1200,12000,3,1"
    halted = "2026-12-28,sh.600000,10,10,10,10,10,0,0,3,0"
    later = "2026-12-29,sh.600000,9,9,9,9,9,1200,10800,3,1"
    batch = parse_daily("\n".join([header, earlier, halted, later]).encode(), now=NOW)
    assert batch.skipped_suspensions == 1 and len(batch.rows) == 2
    assert batch.rows[-1].pre_close_fen == 900
    assert not any("个交易日" in note for note in batch.warnings)
    assert any("1 条前收" in note for note in batch.warnings)


def test_research_moves_across_year_and_holidays_but_stops_at_calendar_boundary():
    assert next_session(date(2026, 12, 31)) == date(2027, 1, 4)
    assert next_session(date(2027, 2, 4)) == date(2027, 2, 15)
    assert next_session(date(2027, 4, 30)) == date(2027, 5, 6)
    assert next_session(date(2027, 9, 30)) == date(2027, 10, 8)
    for unknown in (date(2024, 12, 31), date(2028, 1, 1), date(2028, 1, 3)):
        with pytest.raises(ValueError, match="日历"):
            is_session(unknown)
    with pytest.raises(ValueError, match="日历"):
        next_session(date(2027, 12, 31))


def test_research_matches_the_quote_panel_monthly_totals_in_2027():
    months = [0] * 12
    d = date(2027, 1, 1)
    while d.year == 2027:
        months[d.month - 1] += is_session(d)
        d += timedelta(days=1)
    assert months == [20, 14, 23, 21, 18, 21, 22, 22, 21, 16, 22, 23]
