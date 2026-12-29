"""The streaming suffix must match a fresh full read without formatting older chart points."""

from itertools import groupby

import pytest

from apps.server.realtime import focus_update
from services.market import demo
from services.market.fixture import STOCKS, combine, past_days, visible
from services.market.instruments import CLOSE, DEMO_DAY, replay_second

BOUNDARIES = (
    "09:30:00",
    "09:30:01",
    "09:30:59",
    "09:31:00",
    "09:31:01",
    "10:32:59",
    "10:33:00",
    "10:33:01",
    "10:33:05",
    "11:12:00",
    "11:12:03",
    "11:12:08",
    "11:29:59",
    "11:30:00",
    "12:00:00",
    "12:59:59",
    "13:00:00",
    "13:00:01",
    "14:32:08",
    "14:56:59",
    "14:57:00",
    "14:59:59",
    "15:00:00",
    "15:00:01",
    "17:20:00",
)


@pytest.mark.parametrize("period", demo.PERIODS)
def test_only_visible_suffix_is_formatted(period, monkeypatch):
    formatted = 0
    original = demo._bar

    def measured(candle, average):
        nonlocal formatted
        formatted += 1
        return original(candle, average)

    monkeypatch.setattr(demo, "_bar", measured)
    # Go backwards. Reuse of a later session in earlier bars would be look-ahead.
    for at in reversed(BOUNDARIES):
        for stock in STOCKS:
            full = demo.detail(stock.symbol, at, period)
            bars = full.pop("bars")
            formatted = 0
            patch = focus_update(stock.symbol, at, period).model_dump()
            assert formatted == min(len(bars), 2)
            assert patch == dict(full, period=period, total=len(bars), recent=bars[-2:]), (
                stock.symbol,
                at,
            )


@pytest.mark.parametrize("period", ["week", "month"])
def test_closed_periods_match_uncached_calendar_regrouping(period):
    def key(bar):
        date = bar.day
        return date.isocalendar()[:2] if period == "week" else (date.year, date.month)

    for at in ("17:20:00", "09:30:00", "10:32:59"):
        for stock in STOCKS:
            actual = demo.detail(stock.symbol, at, period)["bars"]
            if stock.symbol == "DEMO02":
                assert actual == []
                continue
            now = replay_second(at)
            today = combine(visible(stock, now)[0], complete=now >= CLOSE)
            expected = []
            for _, group in groupby((*past_days(stock), today), key):
                rows = tuple(group)
                aggregate = combine(rows, complete=rows[-1].day < DEMO_DAY)
                expected.append(demo._bar(aggregate, aggregate.close / 100))
            assert actual == expected
