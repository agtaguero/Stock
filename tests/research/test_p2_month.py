"""Time fences, recovery, confidentiality and evidence for the 20-day fixture."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import UTC, date, timedelta
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

import pytest

from services.research import p2_committee as committee
from services.research.p2_committee import SESSIONS, STAGES, Filing, clock, filing_fixture, visible
from services.research.p2_sessions import Month
from services.research.pilot_teams import Board, Seat
from tests.performance.p2_month import TARGET, render

ONE = timedelta(microseconds=1)


def _to(month: Month, day: int, through: str):
    for d in range(1, day + 1):
        for stage in STAGES:
            month.step(d, stage, clock(d, stage))
            if (d, stage) == (day, through):
                return


def test_fixed_archive_equals_two_real_runs_including_lost_response():
    text = render()
    assert text.encode() == TARGET.read_bytes()
    result = json.loads(text)
    assert result["sameAsControl"] and result["lostResponseStep"] == 28
    data = result["month"]
    assert data.pop("basis") == "synthetic"
    cards = data.pop("tasks")
    assert data == {
        "sessions": 20,
        "realSessions": 0,
        "steps": 100,
        "topics": 1,
        "corrections": 1,
        "missingEvidence": [1],
        "studies": 1,
        "missedOpen": [7],
        "requests": 25,
        "tokens": 5640,
        "quotaPaused": 2,
        "externalRequests": 0,
        "orders": 0,
        "pending": 1,
        "spentFen": 0,
        "sealed": 12,
        "absent": 3,
        "strict": 11,
        "extraBp": 0,
        "labBp": 0,
        "directors": 20,
        "nextReview": ["2027-02-22"],
    }
    assert [row["session"] for row in cards] == [2, 4, 5, 6, 20]
    assert [row["revision"] for row in cards] == [1, 2, 2, 2, 2]
    assert [row["intervention"] for row in cards] == [[], ["B"], [], [], []]
    assert [row["missing"] for row in cards] == [[], [], ["A", "B"], ["C"], []]
    assert all(row["dExcessBp"] == -80 and row["study"] == "B-SIX/recheck-1" for row in cards)
    assert "12000 分" in cards[0]["opinions"]["A"]
    assert "8700 分" in cards[1]["opinions"]["A"]
    assert cards[2]["opinions"]["B"] is None and cards[2]["opinions"]["C"]
    assert cards[3]["opinions"]["C"] is None
    assert all(row["t0"] < row["sealAt"] < row["t1"] <= row["publishedAt"] for row in cards)
    for hidden in (
        "channels",
        "model",
        "notes",
        "pendingToken",
        "messageId",
        "phone",
        "email",
        "provider",
    ):
        assert hidden not in text


def test_clock_and_revisions_at_the_cutoff():
    early, *_, late = filing_fixture()
    cutoff = clock(4, "freeze")
    assert SESSIONS[0] == date(2027, 1, 4) and SESSIONS[-1] == date(2027, 1, 29)
    assert late.usable == cutoff
    for order in (filing_fixture(), tuple(reversed(filing_fixture()))):
        assert visible(order, cutoff - ONE) == early
        assert visible(order, cutoff.astimezone(UTC)) == late
    assert visible((early, replace(late, published=None)), cutoff) == early
    second = replace(late, amount_fen=999, usable=cutoff + ONE)
    assert visible((early, late, second), cutoff) == late
    with pytest.raises(ValueError, match="冲突"):
        visible((early, late, second), cutoff + ONE)
    assert visible((replace(early, usable=early.usable + ONE), early), cutoff) == early
    with pytest.raises(ValueError):
        visible((late,), cutoff.replace(tzinfo=None))


@pytest.mark.parametrize(
    "changes",
    [
        {"amount_fen": True},
        {"amount_fen": 8.7},
        {"revision": 0},
        {"revision": True},
        {"received": clock(4, "freeze") + ONE},
        {"published": clock(4, "freeze")},
        {"usable": clock(3, "freeze")},
        {"received": clock(4, "freeze").replace(tzinfo=None)},
    ],
)
def test_invalid_filing_is_rejected(changes):
    with pytest.raises(ValueError):
        replace(filing_fixture()[-1], **changes)


def test_board_moves_with_daily_clock_and_cannot_relabel_after_signature():
    a, b, c = Seat("A", "1", "openai"), Seat("B", "1", "openai"), Seat("C", "1", "qwen")
    start = clock(2, "freeze")
    with pytest.raises(ValueError):
        Board((a,), cutoff=start.replace(tzinfo=None))
    board = Board((a, b, c), cutoff=start)
    assert board.deadline == clock(2, "publish")
    board.challenge(a, "private")
    board.seal(a, "sealed")
    with pytest.raises(ValueError, match="已经封存"):
        board.transfer(a, "B", "cannot change previous trial")
    board.advance(board.deadline - ONE)
    with pytest.raises(PermissionError):
        board.publish()
    board.transfer(b, "A", "note")
    assert board.interventions(b)[0].until == board.deadline
    board.advance(board.deadline)
    first = board.publish()["A"]
    assert first is not None and first.at == start and board.publish()["C"] is None
    with pytest.raises(PermissionError):
        board.seal(c, "late")


def test_no_role_read_before_barrier_even_after_reopening(tmp_path):
    with Month(tmp_path) as month:
        _to(month, 2, "review")
        with pytest.raises(PermissionError):
            month.published(2)
    with Month(tmp_path) as month:
        with pytest.raises(PermissionError):
            month.summary()
        with pytest.raises(PermissionError):
            month.published(2)
        with pytest.raises(ValueError, match="提前"):
            month.step(2, "publish", clock(2, "publish") - ONE)
        month.step(2, "publish", clock(2, "publish"))
        snapshot = month.published(2)
        assert all(snapshot["opinions"].values())
        snapshot["opinions"].clear()
        assert len(month.published(2)["opinions"]) == 3
        with pytest.raises(PermissionError):
            month.decision(2)
        month.step(2, "director", clock(2, "director"))
        assert month.decision(2)["policy"] == "observe_only"
        assert month.decision(2)["teamCount"] == 3


def test_late_wake_does_not_make_calls_or_backdate_a_vote(tmp_path):
    with Month(tmp_path) as month:
        _to(month, 2, "freeze")
        boundary = clock(2, "publish")
        with patch.object(committee, "replay_cloud", side_effect=AssertionError):
            month.step(2, "review", boundary)
            month.step(2, "publish", boundary)
        observed = month.published(2)
        assert observed["missing"] == ["A", "B", "C"]
        assert not observed["sealAt"] and not observed["study"]


def test_no_backfill_of_a_skipped_freeze_and_no_rewriting_last_seen_revision(tmp_path):
    with Month(tmp_path) as month:
        _to(month, 3, "open")
        when = clock(3, "review")
        month.step(3, "freeze", when)
        _to(month, 3, "director")
        assert month.published(3)["revision"] is None
    changed = replace(filing_fixture()[0], amount_fen=1)
    with Month(tmp_path, (changed,)) as month:
        month.step(4, "open", clock(4, "open"))
        with pytest.raises(ValueError, match="覆盖"):
            month.step(4, "freeze", clock(4, "freeze"))
        assert month.progress == 16
    with Month(tmp_path) as month:
        _to(month, 4, "publish")
        assert month.published(4)["revision"] == 2


def test_one_acceptance_even_when_two_connections_compete_for_pending_result(tmp_path):
    with Month(tmp_path) as month:
        _to(month, 6, "freeze")
    start = Barrier(2)

    def attempt():
        with Month(tmp_path) as month:
            start.wait(timeout=10)
            return month.step(6, "review", clock(6, "review"))

    with patch.object(committee, "replay_cloud", wraps=committee.replay_cloud) as calls:
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(attempt) for _ in range(2)]
            assert [f.result(20) for f in futures] == [28, 28]
        assert calls.call_count == 3
        assert [a.args for a in calls.call_args_list].count(("deepseek", "timeout")) == 1
    with Month(tmp_path) as month:
        with patch.object(committee, "replay_cloud", side_effect=AssertionError):
            assert month.step(6, "review", clock(6, "director")) == 28
            month.step(6, "publish", clock(6, "publish"))
            assert month.published(6)["missing"] == ["C"]


@pytest.mark.parametrize("flag", ["localFallback", "externalRequests", "spentFen"])
def test_unsafe_fixture_fails_the_entire_step(tmp_path, flag):
    with Month(tmp_path) as month:
        _to(month, 2, "freeze")
        packet = committee.replay_cloud("openai", "normal")
        packet[flag] = 1
        with (
            patch.object(committee, "replay_cloud", return_value=packet),
            pytest.raises(PermissionError),
        ):
            month.step(2, "review", clock(2, "review"))
        assert month.progress == 7
        with pytest.raises(PermissionError):
            month.published(2)
        assert month.step(2, "review", clock(2, "review")) == 8


def test_month_refuses_bad_indices_time_travel_skips_and_foreign_databases(tmp_path: Path):
    with Month(tmp_path) as month:
        for d in (0, True, 21):
            with pytest.raises(ValueError):
                month.step(d, "open", clock(1, "open"))
        with pytest.raises(ValueError, match="跨过"):
            month.step(1, "review", clock(1, "review"))
        month.step(1, "open", clock(1, "review"))
        with pytest.raises(ValueError, match="倒退"):
            month.step(1, "freeze", clock(1, "freeze"))
    second = tmp_path / "unrelated"
    second.mkdir()
    path = second / "synthetic-committee-v1.sqlite"
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE unrelated(key INTEGER)")
    before = path.read_bytes()
    with pytest.raises(ValueError, match="意外"):
        Month(second)
    assert path.read_bytes() == before


def test_missing_time_or_too_late_publication_not_known_at_decision():
    late = clock(3, "freeze") + ONE
    unknown = Filing(4, 1234, None, late, late)
    assert visible((unknown,), late) is None
    assert visible((replace(unknown, published=late),), late - ONE) is None
