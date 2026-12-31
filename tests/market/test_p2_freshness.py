"""Independent closed form for the designed collector, plus hostile input checks."""

import json
import random
from datetime import datetime
from io import BytesIO, TextIOWrapper
from pathlib import Path

import pytest

from services.market import p2_freshness as audit
from services.market.export_table import MAX_BYTES, TableError
from services.market.instruments import SHANGHAI
from services.market.p2_freshness_demo import fixture, sample
from services.market.quote_evidence import COLUMNS

DAY = "2025-03-27"
NOW = datetime(2025, 3, 28, tzinfo=SHANGHAI)


def _stamp(at):
    return f"{DAY}T{at}+08:00"


def _row(at="09:30:00", **change):
    return {
        "source_id": "SRC01",
        "symbol": "600667.SH",
        "trade_date": DAY,
        "event_at": _stamp(at),
        "published_at": _stamp(at),
        "received_at": _stamp(at),
        "available_at": _stamp(at),
        "last_fen": "2914",
        "pre_close_fen": "2841",
        "status": "trading",
        "adjustment": "raw",
    } | change


def _csv(*rows):
    return (COLUMNS + "\n" + "".join(",".join(r.values()) + "\n" for r in rows)).encode()


def report(*rows):
    return audit.assess(_csv(*rows), now=NOW)


def _expected(t, limit):
    # Direct inversion of the fixture's even-second event clock and 0.4s
    # availability delay. No counters or calls to the production reducer.
    if t in (34200, 46800):
        return "absent", None
    e = (t - 1) // 2 * 2
    if 34320 <= e < 34500:
        e = 34318
    elif e == 36784:
        return "conflict", None
    elif e == 37142:
        e -= 2
    elif 48600 <= e < 48660:
        return "halted", None
    elif e == 49388:
        return "incomplete", None
    elif e == 52440:
        e -= 2
    return ("fresh" if t - e <= limit else "stale"), (t - e) * 1_000_000


def test_every_grid_point_matches_independent_clock_inversion(monkeypatch):
    limits = {5: 1, 10: 5, 30: 30}
    due = {
        (t, limit)
        for start, end in ((34200, 41400), (46800, 53820))
        for limit, step in limits.items()
        for t in range(start, end, step)
    }
    assert len(due) == 17_538
    check = audit._View.at

    def verify(self, stamp, limit):
        sec, fraction = divmod(stamp, 1_000_000)
        assert not fraction
        due.remove((sec, limit))
        result = check(self, stamp, limit)
        assert result == _expected(sec, limit), (sec, limit)
        return result

    monkeypatch.setattr(audit._View, "at", verify)
    actual = sample()
    path = Path(__file__).resolve().parents[2] / "docs/evidence/p2/freshness.json"
    assert json.loads(path.read_bytes()) == {"mode": "synthetic", **actual}
    assert not due
    assert actual["rows"] == 7023
    assert actual["placed"] == 7020 and actual["undated"] == 1 and actual["outside"] == 2
    assert actual["late"] == 1 and actual["tied"] == 2
    assert actual["receipt_us"] == dict(
        count=7020, p50=300000, p95=300000, p99=300000, maximum=300000
    )
    assert actual["observation_days"] == 0 and not actual["permission_granted"]
    for series, expected in zip(
        actual["profiles"],
        [(14220, 13977, 177, 41), (2844, 2793, 35, 42), (474, 464, 6, 62)],
        strict=True,
    ):
        complete, spans = series["total"], series["spans"]
        assert len(spans) == 16
        assert spans[-1]["due"] == 720 // series["step"]
        assert (
            complete["due"],
            complete["fresh"],
            complete["longest"],
            complete["age_us"]["p99"] // 1_000_000,
        ) == expected
        assert complete["age_us"]["p95"] == 2_000_000
        assert complete["age_us"]["maximum"] == 182_000_000
        assert spans[0]["stale"] == complete["stale"]
        for cause in ("fresh", "absent", "stale", "conflict", "incomplete", "halted", "due"):
            assert complete[cause] == sum(bucket[cause] for bucket in spans)
        assert complete["due"] == sum(
            complete[k] for k in ("fresh", "absent", "stale", "conflict", "incomplete", "halted")
        )


def test_arrival_order_is_not_input_order_and_summary_never_exports_source_material():
    rows = fixture().splitlines()
    body = rows[1:]
    random.Random(71).shuffle(body)
    shuffled = audit.assess(b"\n".join([rows[0], *body]), now=NOW)
    assert shuffled == sample()
    for secret in ("SRC99", "600667", DAY, "2061", "09:30", "last_fen", "symbol"):
        assert secret not in json.dumps(shuffled)


def test_aging_includes_the_exact_limit_then_fails_and_lunch_resets_duration():
    result = report(_row())
    for profile, fresh in zip(result["profiles"], (6, 3, 2), strict=True):
        total = profile["total"]
        assert total["fresh"] == fresh
        assert total["stale"] == 7200 // profile["step"] - fresh
        assert total["absent"] == 7020 // profile["step"]
        assert total["longest"] == total["stale"]
        assert total["age_us"]["maximum"] == (7200 - profile["step"]) * audit.SECOND
        assert all(span["age_us"] is None for span in profile["spans"][8:])


def test_same_clock_does_not_backdate_a_conflict():
    early = _row()
    duplicate = _row(last_fen="2915", available_at=_stamp("09:47:00"))
    newer = _row("09:47:05")
    base = report(early)["profiles"][0]["spans"]
    merged = report(newer, duplicate, early)["profiles"][0]["spans"]
    assert merged[0] == base[0]
    assert merged[1]["conflict"] == 5
    assert merged[1]["fresh"] == 6
    assert merged[1]["age_us"]["maximum"] == 1019_000_000


def test_late_old_price_never_replaces_new_or_reopens_a_halt():
    old = _row(available_at=_stamp("09:30:04"))
    latest = _row("09:30:02")
    stopped = _row("09:30:03", status="halted")
    result = report(old, latest, stopped)
    first = result["profiles"][0]["spans"][0]
    assert result["late"] == 1
    assert (first["absent"], first["fresh"], first["halted"]) == (2, 1, 897)


def test_explicit_equal_available_marks_all_tied_ineligible_until_new_event():
    result = report(_row(available_at=_stamp("09:30:02")), _row("09:30:02"), _row("09:30:09"))
    first = result["profiles"][0]["spans"][0]
    assert result["tied"] == 2
    assert (first["absent"], first["conflict"], first["fresh"]) == (2, 7, 6)


def test_missing_trade_clock_and_bad_basis_disable_latest_value_until_replaced():
    result = report(
        _row(), _row("09:30:02", event_at=""), _row("09:30:05", adjustment="hfq"), _row("09:30:09")
    )
    first = result["profiles"][0]["spans"][0]
    assert (first["incomplete"], first["fresh"]) == (7, 8)
    assert result["receipt_us"]["count"] == 3


def test_previous_close_disagreement_is_seen_only_after_delivery_and_spans_lunch():
    result = report(_row(), _row("10:00:00", pre_close_fen="2900"), _row("13:00:00"))
    assert result["reference_conflict"]
    total = result["profiles"][0]["total"]
    assert total["fresh"] == 6
    assert total["conflict"] == 14220 - 1800
    assert total["longest"] == 7194


def test_exact_subseconds_and_zone_are_not_discarded():
    row = _row("09:30:00.000001", event_at=DAY + "T01:30:00.000001Z")
    result = report(row)["profiles"][0]["spans"][0]
    assert result["absent"] == 1
    assert result["fresh"] == 5
    assert result["age_us"]["maximum"] == 898_999_999
    early = _row("09:30:00.999999", available_at=_stamp("09:30:06"))
    assert report(early)["profiles"][0]["total"]["fresh"] == 0


def test_unusable_or_outside_continuous_trading_remains_in_denominator():
    rows = (
        _row(available_at=""),
        _row("09:25:00"),
        _row("11:30:00"),
        _row("11:29:58", available_at=_stamp("13:00:00")),
        _row("14:57:00"),
        _row("15:00:00"),
    )
    r = report(*rows)
    assert r["rows"] == 6 and r["placed"] == 0 and r["outside"] == 5 and r["undated"] == 1
    assert r["receipt_us"] is None
    assert r["profiles"][0]["total"]["absent"] == 14220
    assert r["profiles"][0]["total"]["longest"] == 7200


@pytest.mark.parametrize(
    "change",
    [
        dict(source_id="SRC02"),
        dict(symbol="600000.SH"),
        dict(symbol="430047.BJ"),
        dict(source_id="PRIVATE"),
        dict(status="INVALID"),
        dict(last_fen="5.12"),
        dict(received_at=_stamp("09:29:59")),
        dict(trade_date="2025-03-28"),
        dict(available_at="2025-03-29T00:00:00+08:00"),
        dict(published_at=DAY + "T09:30:00"),
    ],
)
def test_reject_whole_batch_without_values_in_error(change):
    with pytest.raises(TableError, match="第 3 行") as caught:
        report(_row(), _row(**change))
    assert not any(s in str(caught.value) for s in ("600000", "PRIVATE", "INVALID", "5.12", DAY))


def test_reject_other_day_and_unfinished_day_even_before_last_row():
    other = {k: v.replace(DAY, "2025-03-26") for k, v in _row().items()}
    with pytest.raises(TableError, match="一个交易日"):
        report(_row(), other)
    with pytest.raises(TableError, match="早于今天"):
        audit.assess(_csv(_row()), now=datetime(2025, 3, 27, 23, 59, tzinfo=SHANGHAI))
    for d in ("2024-03-27", "2025-03-23"):
        with pytest.raises(TableError):
            report({k: v.replace(DAY, d) for k, v in _row().items()})


@pytest.mark.parametrize(
    "bad", [b"", _csv(), b"{}", b"z" * (MAX_BYTES + 1), b"my_secret,account\n1,2\n"]
)
def test_invalid_submission_is_never_a_demo(bad):
    with pytest.raises(TableError) as caught:
        audit.assess(bad, now=NOW)
    assert "my_secret" not in str(caught.value)


def test_command_rejects_unknown_columns_without_echoing(monkeypatch, capsys):
    monkeypatch.setattr(
        "sys.stdin", TextIOWrapper(BytesIO(b"source_id,my_secret\nSRC01,private\n"))
    )
    assert audit.main() == 2
    out, err = capsys.readouterr()
    assert not out and "private" not in err and "my_secret" not in err
