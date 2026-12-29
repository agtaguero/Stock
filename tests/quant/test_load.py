"""Independent scalar checks for the P0 worker and command-line entry point."""

import json
import statistics
import subprocess
import sys
from fractions import Fraction

from services.quant import run_fixture
from services.quant.load import synthetic_frames


def test_history_is_aligned_with_quote_identity_and_previous_price():
    quotes, history = synthetic_frames()
    assert len(quotes) == len(history) == 5000
    assert quotes["instrument_id"].n_unique() == 5000
    assert history["instrument_id"].n_unique() == 100
    assert history["session_date"].n_unique() == 50
    assert history["session_date"].max() == "2026-12-28"
    for i in range(100):
        last = history.row(50 * i + 49, named=True)
        quote = quotes.row(i, named=True)
        assert last["instrument_id"] == quote["instrument_id"]
        assert last["close_fen"] == quote["previous_fen"]


def test_bounded_load_cross_process_reproducibility():
    command = [sys.executable, "-m", "services.quant", "--stress", "--repeat", "3"]
    result = subprocess.run(command, text=True, capture_output=True, timeout=45, check=True)
    report = json.loads(result.stdout)
    independent = run_fixture(True)
    assert report["dataset_id"] == independent["dataset_id"]
    load = report["load"]
    assert load == independent["load"]
    assert load["quote_count"] == load["history_count"] == 5000
    assert load["advancing"] == 2270
    assert load["declining"] == 2275
    assert load["unchanged"] == 455
    assert load["first_ma3_fen"] == (998 + 999 + 1000) / 3
    assert load["first_momentum_pct"] == round(100 * 49 / 951, 10)
    changes = [Fraction(100, fen) for fen in range(951, 1000)]
    assert load["first_volatility_pct"] == round(statistics.pstdev(changes), 10)
    assert not report["gaps"]
    assert report["resources"]["wall_ms"] > 0
    assert report["resources"]["cpu_ms"] > 0
    warm = report["warm_runs"]
    assert warm["count"] == 2
    assert warm["median_ms"] == statistics.median(warm["wall_ms"])
    assert warm["p95_ms"] == warm["max_ms"] == max(warm["wall_ms"])


def test_plain_fixture_is_offline_and_does_not_generate_stress_data(monkeypatch):
    def unexpected(*_args, **_kwargs):
        raise AssertionError("fixture contacted a server or ran an unrequested load")

    monkeypatch.setattr("socket.socket.connect", unexpected)
    monkeypatch.setattr("services.quant.load.synthetic_frames", unexpected)
    assert "load" not in run_fixture()
