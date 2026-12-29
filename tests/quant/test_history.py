"""Polars writes isolated batches. DuckDB verification workers never write to them."""

from hashlib import sha256

import polars as pl
import pytest

from services.quant import run_history
from services.quant.datasets import SPLIT, ShareChange
from services.quant.fixtures import AS_OF, DAYS, SYMBOL, observation

DEMO = "DEMO01"


def daily(day, price, revision=1, instrument_id=DEMO):
    return dict(
        instrument_id=instrument_id,
        session_date=day,
        open_fen=price,
        high_fen=price,
        low_fen=price,
        close_fen=price,
        volume_shares=1200,
        amount_fen=price * 1200,
        revision=revision,
        quality="ok",
        published_at=day + "T15:00:00+08:00",
        received_at=day + "T15:00:01+08:00",
        available_at=day + "T15:00:02+08:00",
    )


def batch(tmp_path, rows):
    path = tmp_path / "batch.parquet"
    pl.DataFrame(rows).write_parquet(path)
    return dict(
        path=path,
        batch_id="p0-test",
        sha256=sha256(path.read_bytes()).hexdigest(),
        instrument_id=DEMO,
        sessions=DAYS[-2:],
        as_of=AS_OF,
    )


def test_replay_uses_close_version_and_identity_at_cutoff(tmp_path):
    old = daily(DAYS[-1], 3570)
    later = dict(old, revision=2, close_fen=3580, available_at="2026-12-30T10:00:00+08:00")
    rows = [later, old, daily(DAYS[1], 3490), old, daily(DAYS[1], 9900, instrument_id="OTHER")]
    params = batch(tmp_path, rows)
    original = params["path"].read_bytes()
    report = run_history(**params)
    assert report["raw_close_fen"] == [3490, 3570]
    assert report["return_pct"] == round(100 * 80 / 3490, 10)
    assert report["file_sha256"] == params["sha256"]
    assert report["dataset_id"] == run_history(**params)["dataset_id"]
    revised = run_history(**dict(params, as_of="2026-12-30T11:00:00+08:00"))
    assert revised["raw_close_fen"] == [3490, 3580]
    assert report["dataset_id"] != revised["dataset_id"]
    assert params["path"].read_bytes() == original
    assert list(tmp_path.iterdir()) == [params["path"]]


def test_parquet_split_and_rewind(tmp_path):
    params = batch(
        tmp_path,
        [daily(d, p, instrument_id=SYMBOL) for d, p in zip(DAYS, [2000, 1100, 1200], strict=True)],
    )
    split = observation(DAYS[1], SPLIT, ShareChange(1, 2), "09:00:00")
    params.update(instrument_id=SYMBOL, sessions=DAYS, splits=[split])
    assert run_history(**params)["return_pct"] == 20
    earlier = run_history(**dict(params, as_of="2026-12-25T16:00:00+08:00"))
    assert earlier["comparable_close_yuan"] == [20]
    assert earlier["share_multipliers"] == [1]


def test_read_does_not_fall_back_to_latest_batch_or_minute(tmp_path):
    params = batch(tmp_path, [daily(DAYS[-1], 3570)])
    gaps = run_history(**params)["gaps"]
    assert gaps == [{"day": DAYS[1], "field": "close_fen", "reason": "missing_price"}]
    other = batch(tmp_path, [dict(daily(DAYS[-1], 3571), minute="10:32:00")])
    with pytest.raises(ValueError, match="checksum"):
        run_history(**params)
    with pytest.raises(ValueError, match="minute"):
        run_history(**other)
    with pytest.raises(ValueError, match="committed"):
        run_history(**dict(params, path=tmp_path / "absent.parquet"))


def test_minute_history_requires_complete_aligned_sessions(tmp_path):
    from services.quant import run_minute_history
    from services.quant.fixtures import MINUTE_DAYS

    rows = []
    for i, day in enumerate(MINUTE_DAYS):
        shares = 564200 if i == 20 else 69050 + i * 100
        stamp = day + "T10:33:00+08:00"
        rows.append(
            dict(
                daily(day, 1500),
                volume_shares=shares,
                amount_fen=1500 * shares,
                published_at=stamp,
                received_at=stamp,
                available_at=stamp,
                minute="10:32:00",
            )
        )
    info = batch(tmp_path, rows)
    info.update(sessions=MINUTE_DAYS)
    result = run_minute_history(**info)
    assert result["volume_ratio"] == 8.06
    assert result["mean_volume_shares"] == 70000
    assert result["gaps"] == []
    assert run_minute_history(**info, minute="10:33:00")["volume_ratio"] is None
    with pytest.raises(ValueError, match="21"):
        run_minute_history(**dict(info, sessions=MINUTE_DAYS[:-1]))
