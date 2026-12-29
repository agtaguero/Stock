"""Repeatable P0 stress workload with bounded and entirely local data."""

from hashlib import sha256

import numpy as np
import polars as pl

from .fixtures import history_days

QUOTE_COUNT = 5_000
HISTORY_SYMBOLS = 100


def synthetic_frames() -> tuple[pl.DataFrame, pl.DataFrame]:
    """One quote per stock. For the first 100, also return 50 consecutive closes."""
    index = np.arange(QUOTE_COUNT, dtype=np.int64)
    ids = [f"SYNTH:{i:06d}" for i in range(1, QUOTE_COUNT + 1)]
    previous = 1_000 + index % 1_900
    quotes = pl.DataFrame(
        {
            "instrument_id": ids,
            "previous_fen": previous,
            "price_fen": previous + index % 11 - 5,
            "volume_shares": (index % 100 + 1) * 100,
        }
    )
    days = history_days()
    offset = np.arange(len(days), dtype=np.int64) - (len(days) - 1)
    history = pl.DataFrame(
        {
            "instrument_id": np.repeat(ids[:HISTORY_SYMBOLS], len(days)),
            "session_date": days * HISTORY_SYMBOLS,
            "close_fen": (previous[:HISTORY_SYMBOLS, None] + offset).ravel(),
        }
    )
    return quotes, history


def stress_load() -> dict[str, object]:
    quotes, history = synthetic_frames()
    # Stable secondary order on instrument identity, independent of scheduling.
    screen = quotes.with_columns(
        (pl.col("price_fen") / pl.col("previous_fen") - 1).alias("change")
    ).sort(["change", "instrument_id"], descending=[True, False])
    ordered = history.sort(["instrument_id", "session_date"])
    matrix = ordered["close_fen"].to_numpy().reshape(HISTORY_SYMBOLS, -1)
    changes = np.diff(matrix, axis=1) / matrix[:, :-1]
    mean = matrix[:, -3:].mean(axis=1)
    momentum = matrix[:, -1] / matrix[:, 0] - 1
    volatility = changes.std(axis=1, ddof=0)
    # Fingerprint exact integer inputs and a quantised factor matrix, never timing or PIDs.
    digest = sha256()
    for frame in (quotes, ordered):
        digest.update(frame.write_csv().encode())
    factors = np.column_stack((mean, momentum * 100, volatility * 100))
    digest.update(np.rint(factors * 1e8).astype("<i8").tobytes())
    return {
        "version": "p0-load/v1",
        "quote_count": quotes.height,
        "history_count": history.height,
        "history_symbols": HISTORY_SYMBOLS,
        "sessions_per_symbol": int(matrix.shape[1]),
        "leaders": screen["instrument_id"][:5].to_list(),
        "advancing": int((screen["change"] > 0).sum()),
        "declining": int((screen["change"] < 0).sum()),
        "unchanged": int((screen["change"] == 0).sum()),
        "first_ma3_fen": float(mean[0]),
        "first_momentum_pct": round(float(momentum[0]) * 100, 10),
        "first_volatility_pct": round(float(volatility[0]) * 100, 10),
        "sha256": digest.hexdigest(),
    }
