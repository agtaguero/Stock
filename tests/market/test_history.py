"""Batch boundaries, interrupted staging and historical consistency (M05/M10)."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256

import pytest

from services.market import history


@pytest.fixture(scope="module")
def prices():
    return history.demo_batch()


@pytest.fixture(scope="module")
def minutes():
    return history.demo_batch("minute")


def test_freeze_replay_and_retry_original(tmp_path, minutes):
    sample = minutes[:24]
    first = history.write_batch(tmp_path, sample, period="minute")
    assert first["first"].endswith("09:30:00") and first["count"] == 24
    assert first["sha256"] == sha256((tmp_path / first["path"]).read_bytes()).hexdigest()
    reversed_input = [dict(reversed(tuple(r.items()))) for r in reversed(sample)]
    retry = history.write_batch(tmp_path, reversed_input, period="minute")
    assert retry == first
    assert history.read_batch(tmp_path, first) == sample
    # Same session but a newly recorded correction must never alter this snapshot.
    correction = [
        dict(
            r,
            revision=2,
            received_at="2026-12-29T17:00:00+08:00",
            available_at="2026-12-29T17:00:05+08:00",
        )
        for r in sample
    ]
    second = history.write_batch(tmp_path, correction, period="minute")
    assert first["path"] != second["path"]
    assert history.read_batch(tmp_path, first) == sample
    assert history.read_batch(tmp_path, second) == correction


def test_file_staging_failures_and_pre_manifest_retry(tmp_path, prices, monkeypatch):
    sample = prices[:4]

    def power_loss(*args):
        raise OSError("interruption")

    with monkeypatch.context() as m:
        m.setattr(history.os, "link", power_loss)
        with pytest.raises(OSError):
            history.write_batch(tmp_path, sample)
    assert not list(tmp_path.rglob("*.parquet"))
    with monkeypatch.context() as m:
        m.setattr(history, "_fsync_directory", power_loss)
        with pytest.raises(OSError):
            history.write_batch(tmp_path, sample)
    assert len(list(tmp_path.rglob("*.parquet"))) == 1
    entry = history.write_batch(tmp_path, sample)
    assert history.read_batch(tmp_path, entry) == sample
    assert len(list(tmp_path.rglob("*.parquet"))) == 1
    assert not list(tmp_path.rglob("*.tmp"))


def test_concurrent_retry_links_one_file(tmp_path, prices):
    with ThreadPoolExecutor(3) as workers:
        entries = list(workers.map(lambda _: history.write_batch(tmp_path, prices[:4]), range(3)))
    assert entries[0] == entries[1] == entries[2]
    history.verify_batch(tmp_path, entries[0])
    assert len(list(tmp_path.rglob("*.parquet"))) == 1


def test_version_integrity_and_stable_schema(tmp_path, prices):
    entry = history.write_batch(tmp_path, prices[:4])
    for bad in (
        dict(count=7),
        dict(period="1d"),
        dict(id="f" * 64),
        dict(path="../stale.parquet"),
        dict(first="../2025-01-02"),
        dict(sha256="f" * 64),
        dict(last="2027-06-22"),
    ):
        with pytest.raises((ValueError, OSError)):
            history.verify_batch(tmp_path, entry | bad)
    file = tmp_path / entry["path"]
    file.write_bytes(b"bad")
    with pytest.raises(ValueError, match="校验失败"):
        history.read_batch(tmp_path, entry)
    with pytest.raises(ValueError):
        history.write_batch(tmp_path, prices[:4])
    assert file.read_bytes() == b"bad"


def test_reject_invalid_rows_before_staging(tmp_path, prices, minutes):
    row = prices[0]
    for invalid in [
        [],
        [row, row],
        [dict(row, high_fen=1)],
        [dict(row, volume_shares=True)],
        [dict(row, amount_fen=2**63)],
        [dict(row, secret="unrecognized")],
        [dict(row, published_at="2025-01-02T14:59:59+08:00")],
        [dict(row, available_at="2025-01-02T14:59:59+08:00")],
        [dict(row, received_at="2025-01-02 15:00:00")],
        [dict(row, quality="guess")],
        [dict(row, session_date="2025-01-01")],
    ]:
        with pytest.raises(ValueError):
            history.write_batch(tmp_path, invalid)
    for bad_time in ("12:00:00", "14:58:00", "10:33:01"):
        with pytest.raises(ValueError):
            history.write_batch(tmp_path, [dict(minutes[0], minute=bad_time)], period="minute")
    assert not list(tmp_path.rglob("*.parquet"))


def test_full_session_fixture_rejects_a_real_minute_hole(monkeypatch):
    original = history.past_minutes

    def missing(stock, day):
        series = original(stock, day)
        return series[:62] + series[63:]

    monkeypatch.setattr(history, "past_minutes", missing)
    with pytest.raises(ValueError, match="缺少分钟 10:32:00"):
        history.demo_batch("minute")


def test_minute_source_and_daily_totals_reconcile(prices, minutes):
    assert {row["instrument_id"] for row in prices} == {s.symbol for s in history.STOCKS} - {
        "DEMO02"
    }
    assert len(prices) == 5796
    assert len(minutes) == 19278
    by_key = {}
    for minute in minutes:
        key = minute["instrument_id"], minute["session_date"]
        by_key.setdefault(key, []).append(minute)
    for day in prices:
        if not (group := by_key.get((day["instrument_id"], day["session_date"]))):
            continue
        assert len(group) == 238
        assert [group[0]["minute"], group[-1]["minute"]] == ["09:30:00", "14:57:00"]
        assert group[-1]["available_at"].endswith("T15:00:00+08:00")
        assert group[0]["open_fen"] == day["open_fen"]
        assert group[-1]["close_fen"] == day["close_fen"]
        assert max(m["high_fen"] for m in group) == day["high_fen"]
        assert min(m["low_fen"] for m in group) == day["low_fen"]
        for field in ("amount_fen", "volume_shares"):
            assert sum(m[field] for m in group) == day[field]
    volume = [
        m["volume_shares"]
        for m in minutes
        if m["instrument_id"] == "DEMO01" and m["minute"] == "10:32:00"
    ]
    assert len(volume) == 21 and sum(volume[:-1]) == 20 * 70000
    assert volume[-1] / 70000 == 8.06
