import json
from dataclasses import replace
from datetime import date, datetime, timedelta

import pytest

from services.quant.p2_blind import (
    AS_OF,
    FROZEN,
    REGISTERED,
    Signal,
    following,
    for_close,
    register,
)
from tests.performance.p2_blind import ARCHIVE, BASE, render


def test_six_fictional_subsequent_windows_and_no_outcomes_or_previews():
    assert render().encode() == ARCHIVE.read_bytes()
    r = register()
    assert set(r) == {
        "days",
        "first",
        "version",
        "required",
        "horizon",
        "legacyExploratory",
        "legacyUsed",
    }
    assert r["first"] == "2027-01-04" and r["required"] == 60
    assert r["legacyExploratory"] + r["legacyUsed"] == 250
    assert r["horizon"] == 5 and len(r["days"]) == 30
    # Independently count Monday through Friday in this fixed January window.
    expected = {5: 12, 8: 15, 13: 20, 15: 22, 21: 28, 26: 33}

    def jan(i):
        return date(2027, 1, 1) + timedelta(days=i - 1)

    for i, row in enumerate(r["days"]):
        at = FROZEN + timedelta(days=i)
        assert row["date"] == at.isoformat()
        assert set(row) == {"date", "session", "records", "mature", "effective", "lowTurnoverDays"}
        assert row["session"] == (at.weekday() < 5 and at != jan(1))
        assert len(row["records"]) == sum(at >= jan(d) for d in expected)
        assert row["effective"] == row["mature"] == sum(at >= jan(d) for d in expected.values())
        assert row["lowTurnoverDays"] == sum(
            jan(d) <= at and jan(d).weekday() < 5 for d in range(22, 29)
        )
        for j, item in enumerate(row["records"], 1):
            signal = list(expected)[j - 1]
            observed = sum(
                jan(d) <= at and jan(d).weekday() < 5
                for d in range(signal + 1, expected[signal] + 1)
            )
            assert set(item) == {"id", "signal", "observed", "review", "mergedInto", "name"}
            assert item["id"] == f"N{j:03d}" and item["signal"] == jan(signal).isoformat()
            assert (
                item["observed"] == observed and item["review"] == jan(expected[signal]).isoformat()
            )
            assert item["mergedInto"] is None
    assert r["days"][-1]["records"][-1] == {
        "id": "N006",
        "signal": "2027-01-26",
        "review": "2027-02-02",
        "name": "青禾制造",
        "observed": 2,
        "mergedInto": None,
    }


def test_old_archive_overlap_is_not_a_new_independent_chance():
    archive = json.loads((BASE / "services/market/trial_v32.json").read_bytes())
    early, late = archive["samples"][5:7]
    assert (early["id"], late["id"]) == ("L006", "L007")
    expected = json.loads(render())["overlap"]
    for item in (early, late):
        assert item["name"] == "松云材料"
        assert [x["day"] for x in archive["curve"][item["point"] + 1 : item["point"] + 6]] == [
            x[5:] for x in expected[item["id"]]
        ]
    assert sorted(set(expected["L006"]) & set(expected["L007"])) == [
        "2026-02-" + x for x in ("09", "10", "11", "12")
    ]
    assert archive["samples"][0]["grossBp"] == 404 and archive["samples"][0]["netBp"] == 392


def test_conflicts_are_filtered_at_the_requested_time_and_duplicate_receipts_are_idempotent():
    changed = replace(REGISTERED[-1], name="另一名称")
    rows = REGISTERED + (changed,)
    before = date(2027, 1, 25)
    assert for_close(before, rows) == for_close(before)
    assert for_close(AS_OF, REGISTERED[::-1] * 2) == for_close(AS_OF)
    with pytest.raises(ValueError, match="冲突"):
        for_close(AS_OF, rows)
    with pytest.raises(ValueError, match="改号"):
        for_close(AS_OF, REGISTERED + (replace(REGISTERED[1], number=7),))


def test_overlap_is_measured_on_actual_holding_days_and_keeps_both_rows():
    def s(key, day):
        return Signal(key, "独立样例", date(2027, 1, day))

    early = s(1, 5)
    other = s(2, 6)
    next_ = s(3, 12)
    sample = for_close(AS_OF, (next_, other, early))
    assert sample["mature"] == 3 and sample["effective"] == 2
    assert [r["mergedInto"] for r in sample["records"]] == [None, "N001", None]


@pytest.mark.parametrize(
    "at", [date(2026, 12, 29), date(2027, 1, 29), date(2026, 2, 9), datetime(2027, 1, 15)]
)
def test_before_freeze_and_after_archive_are_rejected(at):
    with pytest.raises(ValueError):
        for_close(at)


@pytest.mark.parametrize(
    "at", [date(2026, 12, 31), date(2027, 1, 3), date(2027, 1, 9), date(2027, 1, 29)]
)
def test_old_and_closed_session_signals_are_rejected(at):
    with pytest.raises(ValueError):
        Signal(6, "样例", at)
    if at.weekday() > 4:
        with pytest.raises(ValueError):
            following(at)
