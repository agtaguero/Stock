"""Cross-check Data's public P0 demonstration and Parquet records against fixed expectations."""

from datetime import date

from services.market.demo import detail
from services.market.history import demo_batch, write_batch

SYMBOL = "DEMO01"
SESSIONS = ("2026-12-25", "2026-12-28", "2026-12-29")
MINUTE_SESSIONS = [
    f"2026-12-{day:02d}" for day in range(1, 30) if date(2026, 12, day).weekday() < 5
]


def test_data_to_quant_daily_and_minute(tmp_path):
    from services.quant import run_history, run_minute_history

    day_rows = demo_batch("day")
    minute_rows = demo_batch("minute")
    assert len(day_rows) == 5796
    assert len(minute_rows) == 19278
    assert all(row["instrument_id"] != "DEMO02" for row in day_rows)
    daily = write_batch(tmp_path, day_rows)
    intraday = write_batch(tmp_path, minute_rows, period="minute")
    inputs = dict(
        path=tmp_path / daily["path"],
        batch_id=daily["id"],
        sha256=daily["sha256"],
        instrument_id=SYMBOL,
        sessions=SESSIONS,
    )
    before = run_history(**inputs, as_of="2026-12-29T14:59:59+08:00")
    assert before["raw_close_fen"] == [3498, 3490, None]
    assert before["return_pct"] is None
    frozen = run_history(**inputs, as_of="2026-12-29T15:00:00+08:00")
    assert frozen["raw_close_fen"] == [3498, 3490, 3570]
    assert frozen["return_pct"] == round(100 * (3570 - 3498) / 3498, 10)
    assert frozen["gaps"] == []

    stock = [r for r in minute_rows if r["instrument_id"] == SYMBOL]
    rows = [r for r in stock if r["session_date"] == "2026-12-29"]
    assert len(rows) == 238
    assert rows[0]["open_fen"] == 3492 and rows[-1]["close_fen"] == 3570
    assert max(r["high_fen"] for r in rows) == 3582
    assert min(r["low_fen"] for r in rows) == 3472
    assert sum(r["volume_shares"] for r in rows) == 25_513_600
    assert sum(r["amount_fen"] for r in rows) == 90_410_723_000
    prior = [r for r in stock if r["minute"] == "10:32:00" and r["session_date"] < "2026-12-29"]
    assert len(prior) == 20 and sum(r["volume_shares"] for r in prior) == 1_400_000
    common = dict(
        path=tmp_path / intraday["path"],
        batch_id=intraday["id"],
        sha256=intraday["sha256"],
        instrument_id=SYMBOL,
        sessions=MINUTE_SESSIONS,
        minute="10:32:00",
    )
    pending = run_minute_history(**common, as_of="2026-12-29T10:32:59+08:00")
    assert pending["volume_ratio"] is pending["volume_shares"] is None
    closed = run_minute_history(**common, as_of="2026-12-29T10:33:00+08:00")
    assert closed["gaps"] == []
    assert closed["volume_shares"] == 564200
    assert closed["mean_volume_shares"] == 70000
    assert closed["volume_ratio"] == 8.06


def test_replay_reversal_does_not_leak_later_price_or_events():
    checkpoints = (
        ("10:32:59", 559800, False, []),
        ("10:33:00", 564200, True, ["10:33:00"]),
        ("10:33:01", 564200, True, ["10:33:00", "10:33:01"]),
        ("10:33:05", 564200, True, ["10:33:00", "10:33:01", "10:33:05"]),
    )
    for clock, volume, completed, times in (*checkpoints, *reversed(checkpoints)):
        frame = detail(SYMBOL, clock)
        bar = next(row for row in frame["bars"] if row["time"].endswith("10:32:00"))
        assert bar["volume"] == volume
        assert bar["complete"] is completed
        assert [
            row["time"][-8:] for row in frame["events"] if row["time"].startswith("2026-12-29")
        ] == times
        assert all(row["time"][-8:] <= clock for row in frame["bars"])
    assert detail(SYMBOL, "10:33:01")["quote"]["price"] == 35.37
    assert detail(SYMBOL, "14:32:08")["quote"]["price"] == 35.58
    assert detail("DEMO02", "17:20:00", "day")["bars"] == []
    assert detail("DEMO02", "17:20:00")["quote"]["price"] == 23.54
    assert detail("DEMO03", "17:20:00")["quote"]["price"] == 31.24
    assert not any(
        row["kind"] in {"research", "order"} for row in detail("DEMO04", "17:20:00")["events"]
    )


def test_week_and_month_mid_session_with_no_future_close():
    for at in ("10:33:01", "14:32:08", "15:00:00"):
        daily = detail(SYMBOL, at, "day")["bars"]
        for period, first in (("week", "2026-12-28"), ("month", "2026-12-01")):
            rows = [row for row in daily if row["time"][:10] >= first]
            bar = detail(SYMBOL, at, period)["bars"][-1]
            assert bar["open"] == rows[0]["open"]
            assert bar["high"] == max(row["high"] for row in rows)
            assert bar["low"] == min(row["low"] for row in rows)
            assert bar["close"] == rows[-1]["close"]
            assert bar["volume"] == sum(row["volume"] for row in rows)
            assert bar["complete"] is False
