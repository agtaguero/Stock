"""No network, broker data, personal account fields or trading credentials."""

from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from io import BytesIO, TextIOWrapper
from unittest.mock import patch

import pytest

from services.market.export_table import MAX_BYTES, TableError
from services.market.instruments import SHANGHAI
from services.market.quote_evidence import COLUMNS, inspect_quotes, main

DAY = "2026-02-26"
NOW = datetime(2026, 2, 26, 16, tzinfo=SHANGHAI)


def _stamp(at):
    return f"{DAY}T{at}+08:00"


def _row(**values):
    return {
        "source_id": "SRC01",
        "symbol": "600667.SH",
        "trade_date": DAY,
        "event_at": f"{DAY}T01:30:01.005Z",
        "published_at": _stamp("09:30:01.050"),
        "received_at": _stamp("09:30:01.250"),
        "available_at": _stamp("09:30:01.350001"),
        "last_fen": "2914",
        "pre_close_fen": "2841",
        "status": "trading",
        "adjustment": "raw",
    } | values


def _csv(*rows):
    return (COLUMNS + "\n" + "".join(",".join(r.values()) + "\n" for r in rows)).encode()


def test_separate_streams_keep_declared_clock_delay_distinct_from_file_time():
    report = inspect_quotes(
        _csv(_row(), _row(source_id="SRC02"), _row(symbol="000001.SZ")), now=NOW.astimezone(UTC)
    )
    assert report.rows == report.complete_rows == 3
    assert report.sources == report.symbols == 2
    assert report.file_received_at == report.file_checked_at == NOW
    assert report.max_reported_delay_us == 345001
    assert not report.issues and not report.examples
    assert not any(value in str(asdict(report)) for value in ("2914", "2841", "SRC02", "600667"))


def test_missing_event_is_not_copied_from_later_clock_and_halted_rows_remain_distinct():
    report = inspect_quotes(
        _csv(
            _row(event_at="", pre_close_fen="", status="", adjustment="unknown"),
            _row(symbol="000001.SZ", status="halted", adjustment="qfq", last_fen=""),
        ),
        now=NOW,
    )
    assert report.complete_rows == 0
    assert report.max_reported_delay_us is None
    assert dict(report.issues) == {
        "missing_event_at": 1,
        "missing_pre_close_fen": 1,
        "unknown_status": 1,
        "unknown_basis": 1,
        "adjusted": 1,
        "halted": 1,
        "missing_last_fen": 1,
    }
    assert [n for n, _ in report.examples] == [2, 3]


def test_out_of_order_file_late_older_event_and_ties_are_not_resolved_by_line_number():
    first = _row()
    late_old = _row(event_at=_stamp("09:30:00"), available_at=_stamp("09:30:02"))
    for rows in ((first, late_old), (late_old, first)):
        audit = inspect_quotes(_csv(*rows), now=NOW)
        assert dict(audit.issues) == {"late_older_event": 1}
        assert audit.complete_rows == 1
    audit = inspect_quotes(_csv(first, first, late_old), now=NOW)
    assert dict(audit.issues) == {
        "same_event_time": 2,
        "same_available_time": 2,
        "late_older_event": 1,
    }
    assert audit.complete_rows == 0
    assert len(inspect_quotes(_csv(*[first] * 10), now=NOW).examples) == 6


@pytest.mark.parametrize(
    ("at", "valid"),
    [
        ("09:24:59", False),
        ("09:25:00", True),
        ("09:30:00", True),
        ("11:30:01", False),
        ("12:20:00", False),
        ("13:00:00", True),
        ("14:57:00", False),
        ("15:00:00", True),
        ("15:08:00", False),
    ],
)
def test_regular_trade_clock_filter_is_not_a_claim_of_execution(at, valid):
    stamp = _stamp(at)
    row = _row(event_at=stamp, published_at=stamp, received_at=stamp, available_at=stamp)
    audit = inspect_quotes(_csv(row), now=NOW)
    assert audit.complete_rows == int(valid)
    assert audit.max_reported_delay_us == (0 if valid else None)
    assert ("outside_regular_match" in dict(audit.issues)) != valid


def test_no_unannounced_holidays_are_inferred_or_unknown_clocks_assumed():
    row = _row(
        trade_date="2028-01-10", event_at="", published_at="", received_at="", available_at=""
    )
    report = inspect_quotes(_csv(row), now=NOW.replace(year=2028))
    assert report.complete_rows == 0
    assert set(dict(report.issues)) == {
        "calendar_unverified",
        "missing_event_at",
        "missing_published_at",
        "missing_received_at",
        "missing_available_at",
    }


@pytest.mark.parametrize(
    "changes",
    [
        {"source_id": "private"},
        {"symbol": "DEMO01"},
        {"symbol": "000001.SH"},
        {"symbol": "920002.BJ"},
        {"trade_date": "2026-02-17"},
        {"trade_date": "2026-02-27"},
        {"event_at": "2026-02-26T01:30:01"},
        {"event_at": "2026-02-25T09:30:01+08:00"},
        {"event_at": _stamp("09:30:01.0000001")},
        {"event_at": _stamp("25:61:00")},
        {"available_at": _stamp("16:00:01")},
        {"available_at": _stamp("09:30:01.020")},
        {"published_at": _stamp("09:30:01.251")},
        {"last_fen": "29.14"},
        {"last_fen": "9007199254740992"},
        {"pre_close_fen": "0"},
        {"pre_close_fen": "-1"},
        {"status": "true"},
        {"adjustment": "private"},
    ],
)
def test_rejects_bad_input_with_line_number_not_values(changes):
    with pytest.raises(TableError, match="第 3 行") as exc:
        inspect_quotes(_csv(_row(), _row(**changes)), now=NOW)
    assert "private" not in str(exc.value)


def test_rejects_extra_account_columns_and_limits_before_consuming_rows():
    for invalid in (
        _csv(_row()).replace(b"status", b"account"),
        _csv(_row()).replace(b"status", b"last_fen"),
        _csv(_row()).replace(b"status", b"account,status"),
        _csv(),
        b" " * (MAX_BYTES + 1),
        b"{ }",
    ):
        with pytest.raises(TableError):
            inspect_quotes(invalid, now=NOW)


def test_stdin_only_command_emits_safe_aggregates_or_sanitized_failure(capsys):
    for data, expected in ((_csv(_row()), 0), (_csv(_row(source_id="private")), 2)):
        with (
            patch("sys.argv", ["audit"]),
            patch("sys.stdin", TextIOWrapper(BytesIO(data))),
            patch("services.market.quote_evidence.datetime", wraps=datetime) as clock,
        ):
            clock.now.return_value = NOW + timedelta(seconds=1)
            assert main() == expected
        captured = capsys.readouterr()
        assert all(v not in captured.out for v in ("private", "600667", "2914", "SRC01"))
        assert not captured.err
        if expected == 0:
            assert "offline-audit" in captured.out and '"complete_rows": 1' in captured.out
