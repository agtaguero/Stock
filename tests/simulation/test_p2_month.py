"""Independent arithmetic and time fences for the SIM-RULES monthly paper accounts."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier

import pytest

from services.following.p2_queue import Message, Queue
from services.simulation import p2_month as paper
from tests.performance.p2_journey import TARGET, render


@pytest.fixture(scope="module")
def month():
    raw = render()
    assert raw.encode() == TARGET.read_bytes()
    return json.loads(raw)


def test_crashes_do_not_change_research_or_create_an_external_order(month):
    assert month["sameAsControl"] is True and month["committeeUnchanged"] is True
    assert month["recovered"] == ["M9.phone", "M10.partial"]
    committee = month["committee"]
    assert (committee["steps"], committee["orders"], committee["requests"]) == (100, 0, 25)
    assert committee["nextReview"] == ["2027-02-22"]
    assert committee["pending"] == 1 and committee["missedOpen"] == [7]
    assert committee["extraBp"] == committee["labBp"] == 0
    assert month["liveOrders"] == month["realSends"] == committee["externalRequests"] == 0
    assert month["personalNetFen"] is None
    assert month["pending"] == [{"channel": "phone", "message": "M10.1", "number": 1}]
    assert "scope" not in str(month) and "ticket" not in str(month)


def test_delay_uses_separate_confirmations_for_each_leg(month):
    notes = month["notifications"]
    assert set(notes) == {f"M{n}.{v}" for n in (9, 10) for v in (1, 2, 3)}
    assert sum(map(len, notes.values())) == 11
    assert [(r["channel"], r["state"]) for r in notes["M9.1"]] == [
        ("email", "failed"),
        ("email", "confirmed"),
        ("phone", "confirmed"),
    ]
    assert [(r["channel"], r["state"]) for r in notes["M10.1"]] == [
        ("email", "confirmed"),
        ("phone", "unknown"),
    ]
    for key in ("M9", "M10"):
        assert [r["state"] for r in notes[key + ".2"]] == ["confirmed", "failed"]
        assert [r["channel"] for r in notes[key + ".3"]] == ["email"]
        assert all(r["blocked"] == "expired" for r in notes[key + ".3"])
    legs = [d for d in month["paper"] if d["stage"] != "mark"]
    assert [(r["day"], r["stage"], r["phone"], r["email"]) for r in legs] == [
        (9, "print", 10, 40),
        (9, "release", 10, 40),
        (10, "print", None, 40),
        (10, "release", None, 40),
    ]
    buy, stop_buy, sell, stop_sell = [r["accounts"] for r in legs]
    assert [r["startSeconds"] for r in buy] == [0, 70, 310, 910, 1810]
    assert [r["startSeconds"] for r in sell] == [0, 100, 340, 940, 1840]
    assert [r["status"] for r in stop_buy] == [
        "complete",
        "complete",
        "unfilled",
        "unfilled",
        "expired",
    ]
    assert [r["status"] for r in stop_sell] == ["partial", "unfilled"] + ["no_position"] * 3
    assert sell[0]["filled"] == 400 and sell[0]["frozenShares"] == sell[0]["remaining"] == 600
    assert sell[0]["sellable"] - sell[0]["frozenShares"] == 0
    assert sell[1]["status"] == "waiting" and sell[1]["frozenShares"] == 0
    assert [r["cancelled"] for r in stop_sell] == [600, 1000, 0, 0, 0]
    assert stop_sell[0]["duplicates"] == 1
    for final in (stop_buy, stop_sell):
        assert all(r["frozenFen"] == r["frozenShares"] == r["remaining"] == 0 for r in final)


def test_one_hundred_balances_by_fixed_fen_reference_without_engine(month):
    days = [r for r in month["paper"] if r["stage"] == "mark"]
    assert len(days) == 20
    marks = [None] * 8 + [1020, 1040, 1036, 1022, 1041, 1018, 1003, 998, 1010, 1016, 1033, 1040]
    for i, (point, mark) in enumerate(zip(days, marks, strict=True), 1):
        assert point["day"] == i and point["markFen"] == mark
        assert point["at"].endswith("T15:00:00+08:00")
        assert [r["minutes"] for r in point["accounts"]] == [0, 1, 5, 15, 30]
        for r in point["accounts"]:
            buy = 1000 if i >= 9 and r["minutes"] in (0, 1) else 0
            sell = 400 if i >= 10 and r["minutes"] == 0 else 0
            cost = (510 if buy else 0) + (714 if sell else 0)
            cash = 10_000_000 - buy * 1000 + sell * 1050 - cost
            qty = buy - sell
            assert r["cashFen"] == cash and r["shares"] == qty
            assert r["sellable"] == (0 if i == 9 else qty)
            assert r["totalCostFen"] == cost
            assert r["navFen"] == cash + qty * (mark or 0)
    assert [r["navFen"] for r in days[-1]["accounts"]] == [10_042_776, 10_039_490] + [
        10_000_000
    ] * 3


def _before_buy(book, queue):
    for day in range(1, 9):
        book.step(day, "mark", queue)


def test_late_proof_does_not_allow_a_backdated_fill_or_rewrite_a_snapshot(tmp_path):
    event = Message.BUY_ORDER
    with Queue(tmp_path) as q, paper.Ledger(tmp_path) as book:
        _before_buy(book, q)
        q.follow("phone", True, event.start - timedelta(seconds=1))
        assert q.publish(event, event.start)
        ticket = q.handoff(event, "phone", event.start)
        # Preload proof recorded later than the print with an earlier delivery time.
        q.record(
            ticket,
            "confirmed",
            event.start + timedelta(seconds=76),
            delivered=event.start + timedelta(seconds=10),
        )
        point = book.step(9, "print", q)
        assert point["phone"] is None
        assert q.receipts(event) == (10, None)
        assert [r["status"] for r in point["accounts"]] == ["filled"] + ["unconfirmed"] * 4
        end = book.step(9, "release", q)
        assert all(row["filled"] == 0 for row in end["accounts"][1:])
        point["accounts"].clear()
        assert len(book.step(9, "print", q)["accounts"]) == 5


def test_missing_mark_never_uses_a_fill_as_the_close(tmp_path, monkeypatch):
    monkeypatch.setattr(paper, "MARKS", (None,) * 20)
    with paper.Ledger(tmp_path) as book, Queue(tmp_path) as q:
        _before_buy(book, q)
        book.step(9, "print", q)
        book.step(9, "release", q)
        record = book.step(9, "mark", q)["accounts"]
        assert record[0]["navFen"] is None and record[0]["shares"] == 1000
        assert record[1]["navFen"] == 10_000_000


def test_no_skips_concurrent_checkpoint_and_premature_month_end(tmp_path):
    with paper.Ledger(tmp_path) as book, Queue(tmp_path) as q:
        with pytest.raises(PermissionError):
            book.report()
        for day, stage in [(True, "mark"), (1, "print"), (9, "mark"), (20, "unknown")]:
            with pytest.raises(ValueError):
                book.step(day, stage, q)
        assert book.progress == 0
        _before_buy(book, q)
    ready = Barrier(2)

    def run(_):
        with paper.Ledger(tmp_path) as book, Queue(tmp_path) as q:
            ready.wait(timeout=10)
            return book.step(9, "print", q)

    with ThreadPoolExecutor(max_workers=2) as workers:
        a, b = workers.map(run, [0, 1])
    assert a == b
    with paper.Ledger(tmp_path) as book:
        assert book.progress == 9
        with pytest.raises(PermissionError):
            book.report()
