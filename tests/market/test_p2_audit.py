"""M03/M04 evidence. Every byte in these tests is invented locally."""

import json
import socket
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from itertools import permutations
from unittest.mock import patch

import pytest

from services.market.export_table import TableError
from services.market.instruments import SHANGHAI
from services.market.p2_audit import _compare_at, compare_quotes, exercise, main
from services.market.quote_evidence import COLUMNS

ORIGIN = datetime(2026, 2, 26, 10, tzinfo=SHANGHAI)
NOW = ORIGIN + timedelta(hours=1)
US = timedelta(microseconds=1)


def _row(second=0, *, delay=0, **values):
    event = ORIGIN + timedelta(seconds=second)
    return {
        "symbol": "600001.SH",
        "trade_date": event.date().isoformat(),
        "event_at": event.isoformat(),
        "published_at": event.isoformat(),
        "received_at": event.isoformat(),
        "available_at": (event + timedelta(seconds=delay)).isoformat(),
        "last_fen": "1000",
        "pre_close_fen": "954",
        "status": "trading",
        "adjustment": "raw",
    } | values


def _csv(source, rows, *, reverse=False):
    names = COLUMNS.split(",")
    names.extend(k for k in ("scope", "revision") if any(k in row for row in rows))
    if reverse:
        names.reverse()
    lines = [",".join(names)]
    for entry in rows:
        row = {"source_id": source, "scope": "common", "revision": "1"} | entry
        lines.append(",".join(row[k] for k in names))
    return ("\r\n".join(lines) + "\r\n").encode("utf-8-sig")


def _check(left, right, cutoff=NOW):
    return _compare_at(_csv("SRC01", left), _csv("SRC02", right), NOW, cutoff)


def test_demo_is_repeatable_has_only_aggregates_and_starts_no_transport(monkeypatch):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("离线演练尝试联网")

    monkeypatch.setattr(socket, "socket", forbidden)
    monkeypatch.setattr(socket, "create_connection", forbidden)
    monkeypatch.setattr(socket, "getaddrinfo", forbidden)
    result = exercise()
    assert result == exercise()
    assert result.left.events == result.right.events == 9
    assert (result.aligned, result.only_left, result.only_right) == (8, 1, 1)
    assert (result.price_matches, result.price_conflicts, result.incomparable) == (2, 1, 5)
    assert result.examples[0] == (4, 3, ("price_conflict",))
    assert len(result.examples) == 6
    assert dict(result.left.issues) == dict.fromkeys(
        (
            "after_cutoff",
            "duplicate",
            "late_older_event",
            "missing_event_at",
            "private",
            "reported_delay_over_30s",
            "revision",
            "superseded",
        ),
        1,
    )
    assert not result.independent_sources_verified and not result.permission_granted
    assert result.observation_days == 0
    encoded = json.dumps(asdict(result))
    assert not any(s in encoded for s in ("SRC01", "600001", "1000", "1010", "2026-02"))


def test_legacy_csv_exact_instant_timezone_and_declared_precision():
    left = _csv("SRC01", [_row(), _row(1)], reverse=True)
    right = _csv("SRC02", [_row(event_at="2026-02-26T02:00:00Z"), _row(1, last_fen="1010")])
    result = _compare_at(left, right, NOW)
    assert (result.aligned, result.price_matches, result.price_conflicts) == (2, 1, 1)
    assert result.examples == ((3, 3, ("price_conflict",)),)
    swapped = _compare_at(right, left, NOW)
    assert result == swapped
    same_source = _compare_at(left, right.replace(b"SRC02", b"SRC0001"), NOW)
    assert dict(same_source.issues) == {"same_source": 2}
    assert same_source.incomparable == 2 and not same_source.price_conflicts


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"event_at": ORIGIN.isoformat(timespec="milliseconds")}, "precision_mismatch"),
        ({"status": "halted"}, "status_mismatch"),
        ({"status": "unknown"}, "unknown_status"),
        ({"adjustment": "qfq"}, "basis_mismatch"),
        ({"adjustment": ""}, "unknown_basis"),
        ({"pre_close_fen": "950"}, "reference_mismatch"),
        ({"pre_close_fen": ""}, "missing_pre_close_fen"),
        ({"last_fen": ""}, "missing_last_fen"),
        ({"scope": "common"}, "scope_mismatch"),
    ],
)
def test_unaligned_terms_never_produce_a_price_conflict(change, reason):
    result = _check([_row()], [_row(last_fen="1010") | change])
    assert result.aligned == result.incomparable == 1
    assert dict(result.issues)[reason] == 1
    assert result.price_matches == result.price_conflicts == 0


def test_different_sessions_and_times_are_never_joined_to_the_nearest_price():
    yesterday = _row(-86400)
    different_stock = _row(3, symbol="000001.SZ")
    result = _check([_row(), _row(2), yesterday], [_row(1, last_fen="1010"), different_stock])
    assert result.aligned == 0 and result.only_left == 3 and result.only_right == 2
    assert dict(result.issues) == {
        "left_different_time": 2,
        "left_different_day": 1,
        "right_different_time": 1,
        "right_no_counterpart": 1,
    }
    assert result.price_conflicts == 0


def test_visibility_precedes_revision_selection_and_private_rows_cannot_rewrite_prices():
    a = _row(revision="1", scope="common")
    revised = _row(last_fen="1010", revision="2", delay=5)
    other = _row(scope="common")
    private = _row(last_fen="3000", revision="3", scope="private", source_id="SRC03")
    withheld = _row(status="unknown", scope="unknown")
    cutoff = ORIGIN + timedelta(seconds=5)
    for order in permutations((a, revised, private)):
        before = _check([*order, withheld], [other], cutoff - US)
        assert before.price_matches == 1 and before.incomparable == 0
        assert dict(before.left.issues) == {"after_cutoff": 1, "private": 1, "unknown_scope": 1}
        assert not before.left.examples
        after = _check([*order, withheld], [other], cutoff)
        assert after.price_conflicts == 0 and after.incomparable == 1
        assert dict(after.issues) == {"revised_difference": 1}
        assert dict(after.left.issues) == {
            "private": 1,
            "revision": 1,
            "superseded": 1,
            "unknown_scope": 1,
        }
    # A lower revision arriving later must not reinstate the old price.
    lower = _row(delay=6, revision="1")
    after = _check([lower, revised], [_row(last_fen="1010")])
    assert after.price_matches == 0 and dict(after.issues) == {"revised_match": 1}


def test_duplicate_uses_first_receipt_and_ambiguous_changes_never_choose_a_row():
    late_copy = _row(delay=40)
    result = _check([late_copy, _row(1), _row()], [_row(), _row(1)])
    assert result.price_matches == 2 and dict(result.left.issues) == {"duplicate": 1}
    for order in permutations((_row(), _row(last_fen="1010"), _row(last_fen="1010"))):
        bad = _check(order, [_row()])
        assert not bad.aligned and bad.only_right == 1
        assert dict(bad.left.issues) == {"unversioned_change": 3, "duplicate": 1}
        versioned = _check([r | {"revision": "2"} for r in order], [_row()])
        assert not versioned.aligned and versioned.only_right == 1
        assert dict(versioned.left.issues) == {"revision_collision": 3, "duplicate": 1}


def test_older_tied_stale_and_partial_evidence_do_not_compete_with_current_value():
    late = _row(delay=3)
    fresh = _row(1)
    for first, second in ((late, fresh), (fresh, late)):
        result = _check([first, second], [_row(last_fen="1010"), fresh])
        assert result.price_matches == 1 and result.price_conflicts == 0
        assert dict(result.left.issues) == {"late_older_event": 1}
    tied = _check([_row(delay=1), fresh], [fresh])
    assert not tied.aligned and dict(tied.left.issues) == {"tied_availability": 2}
    assert _check([_row(delay=30)], [_row()]).price_matches == 1
    delayed = (ORIGIN + timedelta(seconds=30) + US).isoformat()
    slow = _check([_row(available_at=delayed)], [_row()])
    assert not slow.aligned and dict(slow.left.issues) == {"reported_delay_over_30s": 1}
    for key in ("event_at", "published_at", "received_at", "available_at"):
        missing = _check([_row() | {key: ""}], [_row()])
        assert not missing.aligned and dict(missing.left.issues) == {"missing_" + key: 1}
    partial = _check([_row(revision="2", available_at=""), _row(revision="1")], [_row()])
    assert not partial.aligned and dict(partial.left.issues)["incomplete_event_history"] == 1


def test_real_submission_gate_is_independent_of_the_reported_source_cutoff():
    a, b = _csv("SRC01", [_row()]), _csv("SRC02", [_row()])
    with patch("services.market.p2_audit.datetime", wraps=datetime) as clock:
        clock.now.return_value = NOW
        assert compare_quotes(a, b, cutoff=ORIGIN.astimezone(UTC), deadline=NOW).price_matches == 1
        with pytest.raises(TableError, match="提交截止"):
            compare_quotes(a, b, cutoff=ORIGIN, deadline=NOW - US)
        with pytest.raises(TableError, match="来源复核截止"):
            compare_quotes(a, b, cutoff=NOW + US)
        with pytest.raises(TableError, match="校时"):
            compare_quotes(a, b, clock_suspect=True)
        clock.now.side_effect = (NOW, NOW - US)
        with pytest.raises(TableError, match="回退"):
            compare_quotes(a, b)


@pytest.mark.parametrize(
    "row",
    [
        _row(event_at="10:00:00"),
        _row(3601),
        _row(trade_date="2026-02-25"),
        _row(received_at=(ORIGIN - US).isoformat()),
        _row(last_fen="10.10"),
        _row(symbol="600001.SZ"),
        _row(scope="not-a-grant"),
        _row(revision="0"),
        _row(revision="01"),
        _row(source_id="SRC02"),
    ],
)
def test_invalid_evidence_has_safe_side_and_line_and_no_raw_value(row):
    with pytest.raises(TableError, match="文件 A · 第 3 行") as exc:
        _check([_row(), row], [_row()])
    assert not any(s in str(exc.value) for s in ("600001", "not-a-grant", "SRC02", "10.10"))


def test_command_only_reads_explicit_local_csv_and_never_echoes_names(tmp_path, capsys):
    a, b = tmp_path / "private-a.csv", tmp_path / "private-b.csv"
    a.write_bytes(_csv("SRC01", [_row()]))
    b.write_bytes(_csv("SRC02", [_row(last_fen="1010")]))

    def invoke(*args, status=2):
        with patch("sys.argv", ["audit", *map(str, args)]):
            assert main() == status
        captured = capsys.readouterr()
        assert not captured.err
        assert not any(
            v in captured.out for v in ("private-a", "private-b", "600001", "1010", "secret")
        )
        return captured.out

    with patch("services.market.p2_audit.datetime", wraps=datetime) as clock:
        clock.now.return_value = NOW
        output = invoke(a, b, "--cutoff", ORIGIN.isoformat(), status=0)
        assert json.loads(output)["price_conflicts"] == 1
        assert json.loads(invoke("--demo", status=0))["mode"] == "synthetic"
        invoke("--demo", a, b)
        invoke("--secret", a, b)
        invoke(a, b, "--cutoff", "secret")
        invoke(a, b, "--clock-suspect")
        invoke("https://secret/a.csv", b)
        invoke("//secret/a.csv", b)
        invoke(tmp_path / "secret.csv", b)
        b.write_bytes(b.read_bytes().replace(b"adjustment", b"secret"))
        assert "文件 B" in invoke(a, b)


def test_scope_or_precision_changes_in_a_single_tick_are_not_duplicate_prices():
    row = _row(scope="local")
    for change, issue in (
        ({"scope": "common"}, "mixed_scope"),
        ({"event_at": ORIGIN.isoformat(timespec="milliseconds")}, "mixed_precision"),
    ):
        result = _check([row, row | change], [_row(last_fen="1010")])
        assert not result.aligned and not result.price_conflicts
        assert dict(result.left.issues) == {issue: 2}


def test_partial_future_correction_and_late_wrong_version_do_not_alter_the_frozen_pair():
    first = _row(revision="1")
    # A known receipt after the cutoff is enough to exclude a partial version.
    partial = _row(revision="2", received_at=(ORIGIN + US).isoformat(), available_at="")
    collision = _row(revision="1", last_fen="2000", available_at=(ORIGIN + US).isoformat())
    result = _check([first, partial, collision], [_row()], cutoff=ORIGIN)
    assert result.price_matches == 1 and dict(result.left.issues) == {"after_cutoff": 2}
    assert not result.left.examples
    unknown = _check([first, partial], [_row()], cutoff=ORIGIN + US)
    assert not unknown.aligned and not unknown.price_matches
    current = _check([first, collision], [_row()], cutoff=ORIGIN + US)
    assert not current.aligned and not current.price_conflicts


def test_local_deadline_before_and_during_read_and_clock_rollback_are_distinct(capsys):
    a, b = _csv("SRC01", [_row()]), _csv("SRC02", [_row()])
    with (
        patch("sys.argv", ["audit", "a.csv", "b.csv", "--deadline", NOW.isoformat()]),
        patch("services.market.p2_audit._read") as reader,
        patch("services.market.p2_audit.datetime", wraps=datetime) as clock,
    ):
        clock.now.return_value = NOW + US
        assert main() == 2 and "提交截止" in capsys.readouterr().out
        reader.assert_not_called()
        reader.side_effect = (a, b, a, b)
        clock.now.side_effect = (NOW, NOW + US, NOW, NOW - US)
        assert main() == 2 and "提交截止" in capsys.readouterr().out
        assert main() == 2 and "读取期间" in capsys.readouterr().out
    with pytest.raises(TableError, match="时区"):
        _compare_at(a, b, NOW, cutoff=ORIGIN.replace(tzinfo=None))


def test_no_raw_data_in_header_rejections_or_unmatched_row_examples():
    data = _csv("SRC02", [_row()])
    for payload in (
        data.replace(b"status", b"symbol"),
        data.replace(b"status", b"status,private_field"),
        data.replace(b"last_fen", b"private_field"),
        b'{"private_field":"sensitive"}',
        b"",
    ):
        with pytest.raises(TableError, match="文件 B") as exc:
            _compare_at(data, payload, NOW)
        assert "private_field" not in str(exc.value)
    result = _check([_row(i) for i in range(10)], [_row(11)])
    assert result.only_left == 10 and result.only_right == 1
    assert len(result.examples) == 6
    assert all(a is not None and b is None for a, b, _ in result.examples)
