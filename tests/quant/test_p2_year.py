import json
import multiprocessing
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import date
from fractions import Fraction
from threading import Barrier

import pytest

from services.quant import p2_year as year
from services.quant import p2_year_store as store
from services.quant.pilot_holdout import AlreadySeen
from tests.performance.p2_year import OUTPUT, archived, files


def test_recorded_data_is_exactly_reproducible_after_reopen(tmp_path):
    recorded = archived(tmp_path)
    assert recorded["result"] == "f9ccb9ac89b35f03af352347b746c84b32a2a6960804b69c01bd8a9d3cf76da6"
    for f, data in files(recorded).items():
        assert (OUTPUT / f).read_bytes() == data.encode()
    a, b, c = recorded["report"]["stages"]
    assert [(s["all"]["valid"], s["all"]["groups"]) for s in (a, b, c)] == [
        (33, 39),
        (36, 42),
        (74, 80),
    ]
    assert [q["valid"] for q in c["quarters"]] == [13, 20, 22, 19]
    assert [i["status"] for i in c["all"]["checks"]] == ["failed", "weak"]
    assert [i["edge"] for i in c["all"]["checks"]] == ["-10923494", "13358750"]
    assert [i["wins"] for i in c["all"]["checks"]] == [36, 43]
    assert c["unused"] == ["2026-12-30", "2026-12-31"]
    for stage, (_, first, last) in zip((a, b, c), year.RANGES, strict=True):
        observed = [d for w in stage["rows"] for d in w["days"]] + stage["unused"]
        assert observed == [d.isoformat() for d in year.days(first, last)]
        assert [row["issue"] for row in stage["rows"] if row["issue"]] == [
            "open-missing",
            "close-halted",
            "signal-prior",
            "close-basis",
            "open-fixed",
            "close-volume",
        ]
    assert all(
        item["status"] == "reference"
        for m in [a["all"], b["all"], *c["quarters"]]
        for item in m["checks"]
    )


@pytest.mark.parametrize(
    "value,expected",
    [
        (1, 1),
        (-1, -1),
        (0, 0),
        (Fraction(-3, 2), -2),
        (Fraction(3, 2), 2),
        (Fraction(-1, 3), 0),
        (Fraction(49999, 100000), 0),
    ],
)
def test_exact_rounding(value, expected):
    assert year._round(Fraction(value)) == expected


@pytest.mark.parametrize(
    "edge,ready,status",
    [
        ([1] * 5, True, "weak"),
        ([1] * 6 + [0] * 50, True, "met"),
        ([1] * 6, False, "short"),
        ([1] * 6, None, "reference"),
        ([1] * 6 + [-6], True, "failed"),
        ([1] * 90 + [-100], True, "failed"),
        ([0] * 74, True, "failed"),
        ([], False, "short"),
    ],
)
def test_ties_and_one_sided_family_correction(edge, ready, status):
    result = year.sign_test(edge, ready)
    assert result["status"] == status
    assert int(result["space"]) == 2 ** sum(x != 0 for x in edge)
    assert result["ties"] == edge.count(0)


def test_tie_identity_not_input_order_or_rounded_value():
    def ratio(num, den):
        return year.Bar(num, num, num, num, den, 10000)

    identical = ratio(101, 100)
    assert year.picks([identical, ratio(202, 200), identical]) == ["Q01", "Q01"]
    assert year.picks(
        [ratio(10**9 + 1, 10**9), ratio(10**9 + 2, 10**9), ratio(10**9 + 3, 10**9)]
    ) == ["Q03", "Q01"]
    assert not year.picks([identical, None, identical])
    book = year.sample()
    before = year.review(book)
    after = year.review({k: dict(reversed(v.items())) for k, v in reversed(book.items())})
    assert before == after


def test_no_later_price_can_rewrite_earlier_choices_or_refill_windows():
    book = year.sample()
    old = year.review(book)["stages"]
    last = old[-1]["rows"][-1]
    day = date.fromisoformat(last["days"][-1])
    del book[last["picks"][0]][day]
    new = year.review(book)["stages"]
    assert new[:2] == old[:2]
    assert new[-1]["rows"][:-1] == old[-1]["rows"][:-1]
    assert new[-1]["rows"][-1] == {**last, "issue": "close-missing", "gross": None}
    del book["REF"][date.fromisoformat(last["days"][0])]
    updated = year.review(book)["stages"][-1]["rows"][-1]
    assert updated == {**last, "issue": "signal-missing", "gross": None}


@pytest.mark.parametrize(
    "index,edit,issue",
    [
        (0, dict(prior=None), "signal-prior"),
        (0, dict(halted=True), "signal-halted"),
        (1, dict(halted=True), "open-halted"),
        (1, dict(volume=9999), "open-volume"),
        (1, dict(prior=None), "open-basis"),
        (2, dict(prior=234567), "close-basis"),
        (2, dict(halted=True), "close-halted"),
        (2, dict(low=1, high=1), "close-fixed"),
        (2, dict(volume=0), "close-volume"),
        (2, dict(volume=10000), ""),
    ],
)
def test_all_four_must_be_complete_before_both_are_counted(index, edit, issue):
    book = year.sample()
    first, second, third, *_ = year.days(date(2026, 1, 1), date(2026, 1, 8))
    triple = (first, second, third)
    pick = year.observe(book, triple)["picks"]
    ref = book["REF"]
    ref[triple[index]] = replace(ref[triple[index]], **edit)
    out = year.observe(book, triple)
    assert out["picks"] == pick and out["issue"] == issue
    assert (out["gross"] is None) == bool(issue)


@pytest.mark.parametrize(
    # The two groups starting at offset 26 split removals between Q2 and Q3.
    # Offset 19 leaves exactly 60 overall but fewer than ten in Q2.
    "remove,expected",
    [((26, 14), True), ((26, 15), False), ((19, 14), False), ((0, 3), True), ((0, 4), False)],
)
def test_quarter_and_whole_period_requirement(remove, expected):
    book = year.sample()
    start, amount = remove
    window = year.review(book)["stages"][-1]
    rows = [
        r for r in window["rows"] if not r["issue"] and (start != 0 or r["days"][0] < "2026-04")
    ]
    for item in rows[start : start + amount]:
        del book["REF"][date.fromisoformat(item["days"][2])]
    data = year.review(book)["stages"][-1]["all"]
    assert data["valid"] == 74 - amount
    assert all((r["status"] != "short") == expected for r in data["checks"])


def test_equal_costs_cancel_in_pairs_but_drawdown_depends_on_order():
    values = [700000, -300000, -400000, 1100000]
    a = year._line(values)
    b = year._line([values[0], values[1], values[3], values[2]])
    assert a["net"] == b["net"] and a["fall"] != b["fall"]
    assert int(a["gross"]) - int(a["net"]) == int(a["net"]) - int(a["stress"]) == 1000000


def test_failed_recheck_preserves_reservation_and_original_receipt(monkeypatch, tmp_path):
    path = tmp_path / "one.sqlite"
    with closing(sqlite3.connect(path)) as db:
        with monkeypatch.context() as patch:
            patch.setattr(store, "sample", lambda: {k: {} for k in year.NAMES})
            with pytest.raises(ValueError, match="四表"):
                store.disclose(db, "run", "B")
        assert not db.in_transaction
        assert db.execute("SELECT count(*) FROM year_claim").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM year_result").fetchone() == (0,)
        with pytest.raises(AlreadySeen):
            store.disclose(db, "run", "B-copy")
        report = store.disclose(db, "run", "B")
        monkeypatch.setattr(store, "review", lambda _: pytest.fail("may not recompute"))
        report["stages"].clear()
        assert len(store.disclose(db, "run", "B")["stages"]) == 3
        with pytest.raises(AlreadySeen):
            store.disclose(db, "new", "B")
        db.execute("UPDATE year_result SET body='{}'")
        db.commit()
        with pytest.raises(ValueError, match="封存记录"):
            store.disclose(db, "run", "B")


def test_refuse_nested_and_invalid_identity():
    with closing(sqlite3.connect(":memory:")) as db:
        for name in ("", "file/path", "REPORT", "x" * 49, json.loads("123")):
            with pytest.raises(ValueError):
                store.reserve(db, name, "B")
        db.execute("BEGIN")
        with pytest.raises(ValueError, match="独立"):
            store.reserve(db, "run", "B")
        assert db.in_transaction
        db.rollback()
        assert not db.execute("SELECT * FROM sqlite_master").fetchall()


def _crash(path, point):
    with closing(sqlite3.connect(path)) as db:
        store.reserve(db, "year-1", "B")
        if point == 1:
            os._exit(71)
        if point == 2:
            db.set_trace_callback(lambda sql: os._exit(72) if sql == "COMMIT" else None)
        store._consume(db, "year-1", "B")
        os._exit(73)


@pytest.mark.parametrize("point", [1, 2, 3])
def test_crash_after_claim_in_transaction_and_after_commit(tmp_path, point):
    path = tmp_path / "closed.sqlite"
    proc = multiprocessing.get_context("spawn").Process(target=_crash, args=(path, point))
    proc.start()
    try:
        proc.join(25)
        assert proc.exitcode == 70 + point
    finally:
        if proc.is_alive():
            proc.terminate()
            proc.join(10)
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT count(*) FROM year_result").fetchone() == (int(point == 3),)
        with pytest.raises(AlreadySeen):
            store.disclose(db, "fork", "D")
        restored = store.disclose(db, "year-1", "B")
        assert restored == json.loads((OUTPUT / "year-review.json").read_text())["report"]
        assert db.execute("SELECT count(*) FROM year_result").fetchone() == (1,)


@pytest.mark.parametrize("same", [True, False])
def test_concurrent_claims_serialize_both_versions(tmp_path, same):
    path = tmp_path / "shared.sqlite"
    barrier = Barrier(3)

    def claim(i):
        with closing(sqlite3.connect(path, timeout=20)) as db:
            barrier.wait(timeout=12)
            try:
                return store.disclose(
                    db,
                    "once" if same else "run-" + str(i),
                    "B" if same else ("B", "B-copy", "D")[i],
                )
            except AlreadySeen:
                return None

    with ThreadPoolExecutor(3) as pool:
        records = list(pool.map(claim, range(3)))
    assert len([r for r in records if r]) == (3 if same else 1)
    assert len({year.digest(r) for r in records if r}) == 1
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT count(*) FROM year_claim").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM year_result").fetchone() == (1,)
