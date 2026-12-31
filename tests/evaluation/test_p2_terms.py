"""Exercise AI14 with a real temporary SQLite journal and synthetic evidence only."""

import json
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from threading import Barrier

import pytest

from services.evaluation.p2_attribution import statement
from services.evaluation.p2_terms import ACTIONS, BENCHMARK, Terms, panel, verify
from services.research.p2_director import Director
from services.research.pilot_teams import Seat
from tests.performance.p2_terms import TARGET, load, render, repeat

FIRST, SECOND = (i for i, row in enumerate(ACTIONS, 1) if row[1] == "appoint")


def test_archive_balances_fees_and_drawdown():
    raw = render()
    assert TARGET.read_text() == raw
    result = json.loads(raw)
    t1, t2, t3 = result["terms"]
    assert t1["model"] == t3["model"] != t2["model"]
    assert t1["endFen"] == t2["startFen"] == 10_048_776
    assert t2["endFen"] == t3["startFen"] == 10_017_576
    assert t3["endFen"] == 10_042_776
    assert [t["gainFen"] for t in result["terms"]] == [48776, -31200, 25200]
    assert [t["feesFen"] for t in result["terms"]] == [1224, 0, 0]
    assert [t["closes"] for t in result["terms"]] == [9, 7, 4]
    assert result["worstDay"] == 16 and result["maxDrawdown"] == [1075, 418474]
    assert t3["priorClosePeakFen"] == result["closePeakFen"] == 10_043_376
    assert result["days"][-1]["drawdownFen"] == 600
    assert result["liveOrders"] == result["externalRequests"] == 0
    assert not result["eligible"]


def test_before_and_after_each_resolution(tmp_path):
    source, _ = load()
    roles = panel()
    with Terms(tmp_path, roles) as book:
        assert statement(book)["asOf"] is None
        for i, (at, kind, day, _) in enumerate(ACTIONS, 1):
            repeat(book, roles, source, i)
            state = statement(book)
            assert state["asOf"] == at.isoformat()
            for call in state["calls"]:
                assert call["issued"] <= state["asOf"]
                assert call["action"] == "continue"
                if call["due"] > state["asOf"][:10]:
                    assert call["correct"] is call["finalFen"] is call["ownerAtMaturity"] is None
            if i == FIRST:
                assert state["cashFen"] == 9_418_776
                assert state["frozen"] == state["shares"] == 600
                assert not state["releases"]
                assert state["navFen"] > state["closePeakFen"] == 10_019_490
                assert state["terms"][-1]["inheritedFrozen"] == 600
            if day == 10 and kind == "release":
                assert state["releases"] == [
                    dict(at=at.isoformat(), term="B-2", cancelled=600, shares=600)
                ]
                assert state["frozen"] == 0 and state["shares"] == 600
                assert state["cashFen"] == 9_418_776
            if i == SECOND:
                first, next_call = state["calls"]
                assert first["correct"] is False and next_call["correct"] is None
                assert state["terms"][-1]["inheritedFrozen"] == 0
        a, b, c = statement(book)["calls"]
        assert (a["author"], a["ownerAtMaturity"], a["finalFen"]) == ("B-1", "B-2", 1018)
        assert (b["author"], b["ownerAtMaturity"], b["finalFen"]) == ("B-2", "B-3", 1010)
        assert a["correct"] is b["correct"] is False
        assert b["mergedInto"] == a["author"]
        assert c["mergedInto"] is c["correct"] is None and c["due"] == "2027-02-02"


def test_seat_and_baseline_cannot_be_supplied_by_actor(tmp_path):
    source, _ = load()
    roles = panel()
    with pytest.raises(ValueError):
        replace(roles, managers=(roles.managers[0],) * 3)
    with Terms(tmp_path, roles) as book:
        first = source[1, "mark"]
        for candidate in (
            Director("candidate"),
            roles.registrar,
            panel().evaluator,
            roles.managers[0],
        ):
            with pytest.raises(PermissionError):
                book.record(1, candidate, book=first)
        with pytest.raises(PermissionError):
            book.record(1, roles.evaluator, book=first, benchmark=BENCHMARK + " ")
        with pytest.raises(ValueError):
            book.record(FIRST, roles.registrar)
        with pytest.raises(ValueError):
            book.record(FIRST, roles.registrar, book=first)
        with pytest.raises(PermissionError):
            book.record(FIRST, roles.evaluator)
        with pytest.raises(ValueError):
            book.record(1, roles.evaluator, book=source[2, "mark"])
        for idx in (True, 1.0, 0, len(ACTIONS) + 1):
            with pytest.raises(ValueError):
                book.record(idx, roles.evaluator, book=first)
        assert book.progress == 0
        for n, (_, kind, _, term) in enumerate(ACTIONS, 1):
            if kind == "hold":
                for actor in (
                    roles.registrar,
                    roles.evaluator,
                    roles.managers[term % 3],
                    Seat("B", f"B-{term}", "openai"),
                ):
                    with pytest.raises(PermissionError):
                        book.record(n, actor)
            repeat(book, roles, source, n)
        with pytest.raises(PermissionError):
            book.record(1, roles.managers[0], book=first)
        assert book.progress == len(ACTIONS)


@pytest.mark.parametrize(
    "key,value",
    [
        ("cashFen", 9_418_777),
        ("filled", 1000),
        ("shares", 0),
        ("minutes", False),
        ("frozenShares", 0),
        ("costFen", 714.0),
        ("cancelled", 600),
        ("remaining", 0),
        ("model", "override"),
        ("startSeconds", 1),
    ],
)
def test_never_change_the_book_at_handover(key, value):
    source, _ = load()
    entry = source[10, "print"]
    entry["accounts"][0][key] = value
    with pytest.raises(ValueError):
        verify(entry)


def test_wrong_day_price_or_duplicated_account():
    source, _ = load()
    entry = source[10, "mark"]
    for delta in (
        dict(at=source[9, "mark"]["at"]),
        dict(day=True),
        dict(markFen=None),
        dict(stage=[]),
        dict(accounts=[entry["accounts"][0]] * 5),
    ):
        with pytest.raises(ValueError):
            verify({**entry, **delta})


def test_refuse_to_append_to_damaged_prefix(tmp_path):
    roles = panel()
    source, _ = load()
    with Terms(tmp_path, roles) as book:
        repeat(book, roles, source, 1)
        forgery = deepcopy(source[1, "mark"])
        forgery["accounts"][0]["cashFen"] += 1
        with pytest.raises(ValueError):
            book.record(1, roles.evaluator, book=forgery)
        damaged = book.records()[0]
        damaged["benchmark"] = "edited"
        db = sqlite3.connect(next(tmp_path.glob("*.sqlite")))
        with db:
            db.execute("UPDATE acts SET value=? WHERE n=1", (json.dumps(damaged),))
        db.close()
        with pytest.raises(ValueError):
            statement(book)
        for n in (1, 2):
            with pytest.raises(ValueError):
                repeat(book, roles, source, n)
        assert book.progress == 1


def test_two_connections_one_handover(tmp_path):
    roles = panel()
    source, _ = load()
    barrier = Barrier(2, timeout=10)

    def write():
        with Terms(tmp_path, roles) as copy:
            barrier.wait()
            repeat(copy, roles, source, FIRST)
            return statement(copy)

    with Terms(tmp_path, roles) as book:
        for n in range(1, FIRST):
            repeat(book, roles, source, n)
        with ThreadPoolExecutor(2) as pool:
            attempts = [pool.submit(write) for _ in range(2)]
        assert attempts[0].result() == attempts[1].result() == statement(book)
        assert book.progress == FIRST


def test_kill_after_saving_frozen_shares_and_resume(tmp_path):
    child = """
import os, sys
from pathlib import Path
from tests.performance.p2_terms import load, Terms, panel, repeat
p = panel()
book = Terms(Path(sys.argv[1]), p)
source, _ = load()
for n in range(1, int(sys.argv[2])+1):
    repeat(book, p, source, n)
os._exit(78)
"""
    result = subprocess.run(
        [sys.executable, "-c", child, str(tmp_path), str(FIRST)],
        cwd=Path(__file__).resolve().parents[2],
        check=False,
        timeout=60,
    )
    assert result.returncode == 78
    roles = panel()
    source, _ = load()
    with Terms(tmp_path, roles) as book:
        assert book.progress == FIRST
        assert statement(book)["frozen"] == 600
        for n in range(1, len(ACTIONS) + 1):
            repeat(book, roles, source, n)
        expected = json.loads(TARGET.read_text())
        view = statement(book)
        assert view == {k: expected[k] for k in view}
