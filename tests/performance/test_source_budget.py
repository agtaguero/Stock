import json

import pytest

from tests.performance.source_budget import Sizing, main, subtotal


def test_public_scenarios_with_no_authority(monkeypatch, capsys):
    monkeypatch.setattr("sys.argv", ["source_budget"])
    main()
    result = json.loads(capsys.readouterr().out)
    assert result["approved"] is False and result["trading_days_credited"] == 0
    forecast = result["capacity"]
    assert forecast["rows"] == 1_440_000_000 and forecast["increment_rows"] == 1_200_000
    assert (
        forecast["min_calls"],
        forecast["minutes_at_quota"],
        forecast["rolling_24h_quota_units"],
    ) == (180000, 360, 1)
    assert forecast["whole_session_calls"] == 185000 and forecast["whole_session_minutes"] == 370
    assert forecast["wire_bytes"] is forecast["stored_bytes"] is None
    assert [subtotal(n) for n in [0, 1, 7, 8, 12]] == [3500, 3700, 4900, 5100, 5900]
    assert subtotal(12, announcements=False) == 4900
    assert subtotal(0, history=None) is None
    assert [subtotal(n, points_included=True) for n in (0, 10, 12)] == [3000, 5000, 5400]
    with pytest.raises(ValueError):
        subtotal(0, announcements=False, points_included=True)


def test_small_batches_round_per_instrument_and_keep_traffic_separate():
    sized = Sizing(
        symbols=5,
        sessions=2,
        bars_per_day=3,
        rows_per_call=5,
        calls_per_minute=3,
        calls_per_24h=8,
        wire_bytes_per_row=6,
        wire_bytes_per_day=50,
        stored_bytes_per_row=2,
    ).project()
    assert sized["min_calls"] == 10 and sized["minutes_at_quota"] == 4
    assert sized["rolling_24h_quota_units"] == 2
    assert sized["wire_bytes"] == 180 and sized["wire_quota_days"] == 4
    assert sized["stored_with_one_copy_bytes"] == 120
    assert Sizing(rows_per_call=100).project()["whole_session_calls"] is None


def test_invalid_or_ambiguous_assumptions():
    for change in (
        {"symbols": True},
        {"sessions": -1},
        {"calls_per_24h": 0},
        {"wire_bytes_per_day": 100},
    ):
        with pytest.raises(ValueError):
            Sizing(**change)
    for months in (-1, 13, True):
        with pytest.raises(ValueError):
            subtotal(months)
