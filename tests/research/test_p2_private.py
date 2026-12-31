import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from copy import copy
from dataclasses import replace
from datetime import timedelta
from threading import Barrier

import pytest

from services.foundation.rehearsal import second
from services.research.p2_private import Response, Room, Ticket, Use
from tests.performance.p2_private import (
    LEDGERS,
    OTHER_PLAN,
    OTHER_TOPIC,
    OUTPUT,
    SIGNAL,
    A,
    B,
    C,
    at,
    report,
    seed,
)


def test_archived_counts_come_from_results_and_include_missing_and_exposed():
    raw = OUTPUT.read_text(encoding="utf-8")
    data = report()
    assert json.loads(raw) == data
    assert data["version"] == "TEAM-2.2/1"
    assert data["checks"]["denied"] == 5 * (5 + 4 + 3)
    assert set(data["probes"]) == {"read", "search", "cache", "log", "export"}
    assert all(
        set(row) == {"plan", "team", "term", "topic", "absent", "new", "purpose", "old", "handover"}
        and all(v is True for k, v in row.items() if k != "purpose")
        and row["purpose"] == {other: True for other in data["probes"] if other != name}
        for name, row in data["probes"].items()
    )
    assert data["budget"] == {"granted": 3, "retained": 1, "delegated": 2, "extra": 0}
    assert data["totals"] == {"strictAB": 2, "absent": 1, "netFen": 9600, "feeFen": 42}
    assert [t["comparableAB"] for t in data["tasks"]] == [False, True, True]
    rows = [s for t in data["tasks"] for s in t["seats"]]
    assert [s["sealed"] for s in rows] == [10, 26, None, 30, 31, 32, 40, 41, 42]
    assert [s["independent"] for s in rows] == [True, False, False] + [True] * 6
    assert [s["team"] for s in rows] == ["A", "B", "C"] * 3
    assert [s["term"] for s in rows] == [1] * 7 + [2, 1]
    assert [s["netFen"] for s in rows] == [12800, -4500, 0, -1000, 600, 700, 1300, -300, 0]
    assert [s["feeFen"] for s in rows] == [5, 8, 2, 4, 6, 5, 5, 4, 3]
    assert [s["relay"] for s in rows if s["relay"]] == [[{"source": "A", "start": 12, "end": 60}]]
    assert not any(
        x in raw for x in [SIGNAL, "仅供", "材料", "草稿", "lease", "body", "summary", "sqlite"]
    )


@pytest.fixture()
def room(tmp_path):
    with Room(tmp_path) as r:
        seed(r)
        yield r


@pytest.mark.parametrize("op", list(Use))
def test_distinct_purpose_identity_foreign_and_absent_return_same_denial(room, op):
    key = room.switch(1, A, at(2), limit=1)[op]
    q = "甲" if op is Use.SEARCH else ""
    errors = []
    for ticket, target in [
        (key, B),
        (key, C),
        (key, OTHER_PLAN),
        (key, OTHER_TOPIC),
        (key, replace(A, topic=999)),
        (Ticket(), A),
        (copy(key), A),
    ]:
        with pytest.raises(PermissionError) as exc:
            room.use(ticket, target, op, at(2), q)
        errors.append(str(exc.value))
    assert len(set(errors)) == 1
    for other in Use:
        if other is not op:
            with pytest.raises(PermissionError):
                room.use(key, A, other, at(2), "甲" if other is Use.SEARCH else "")
    result = room.use(key, A, op, at(2), q)
    assert result.numbers == (() if op in (Use.LOG, Use.CACHE) else (1, 2))
    with pytest.raises(PermissionError):
        room.use(key, A, op, at(2), q)


def test_history_cache_and_exact_match_do_not_include_neighbors_or_private_queries(room):
    keys = room.switch(1, A, at(2))
    room.use(keys[Use.READ], A, Use.READ, at(2))
    for token in ("%", "_", "乙", "丙", "丁", "戊", "private"):
        assert room.use(keys[Use.SEARCH], A, Use.SEARCH, at(2), token) == Response()
    assert room.use(keys[Use.SEARCH], A, Use.SEARCH, at(2), "甲的第二") == Response((2,))
    assert room.use(keys[Use.LOG], A, Use.LOG, at(2)).actions == ("read", *["search"] * 8)
    other = room.switch(2, B, at(2))
    assert room.use(other[Use.LOG], B, Use.LOG, at(2)) == Response()
    assert room.use(other[Use.CACHE], B, Use.CACHE, at(2)) == Response()
    exported = room.use(other[Use.EXPORT], B, Use.EXPORT, at(2))
    assert exported == Response((1,), ("乙仅供乙组",))
    assert "乙" not in repr(exported)
    assert room.use(keys[Use.CACHE], A, Use.CACHE, at(2)).numbers == (1, 2)
    room.add_note(A, "新笔记", at(3))
    assert room.use(keys[Use.CACHE], A, Use.CACHE, at(3)) == Response()
    assert room.use(keys[Use.READ], A, Use.READ, at(3)).numbers == (1, 2, 3)
    assert room.use(keys[Use.CACHE], A, Use.CACHE, at(3)).notes[-1] == "新笔记"


@pytest.mark.parametrize("op", list(Use))
def test_no_old_seat_on_failed_selection_close_or_same_station_reopen(room, tmp_path, op):
    q = "甲" if op is Use.SEARCH else ""
    with Room(tmp_path) as second_window:
        old = room.switch(1, A, at(2))[op]
        separate = room.switch(2, A, at(2))[op]
        with pytest.raises(PermissionError):
            second_window.switch(1, replace(A, topic=123), at(2))
        with pytest.raises(PermissionError):
            room.use(old, A, op, at(2), q)
        room.use(separate, A, op, at(2), q)
        new = room.switch(1, A, at(3))[op]
        with pytest.raises(PermissionError):
            room.use(old, A, op, at(3), q)
        second_window.switch(1, None, at(3))
        with pytest.raises(PermissionError):
            room.use(new, A, op, at(3), q)


def test_restore_is_separate_even_if_station_merit_and_time_match(room, tmp_path):
    key = room.switch(1, A, at(2))[Use.READ]
    child = room.delegate(key, A, Use.READ, 2, at(2))
    room.use(key, A, Use.READ, at(2))
    dest = tmp_path / "backup"
    dest.mkdir()
    room.restore(dest)
    with sqlite3.connect(dest / Room._name) as db:
        for table in ("station", "budget", "cache"):
            assert db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == 0
    db.close()
    with Room(dest) as clone:
        fresh = clone.switch(1, A, at(2))
        for stale in (key, child):
            with pytest.raises(PermissionError):
                clone.use(stale, A, Use.READ, at(2))
        with pytest.raises(PermissionError):
            room.use(fresh[Use.READ], A, Use.READ, at(2))
        assert clone.use(fresh[Use.CACHE], A, Use.CACHE, at(2)) == Response()
        assert room.use(child, A, Use.READ, at(2)).numbers == (1, 2)
    with pytest.raises(FileExistsError):
        room.restore(dest)


@pytest.mark.parametrize("op", [Use.READ, Use.SEARCH])
def test_minimal_child_and_parent_share_limit_through_rejected_requests(room, op):
    key = room.switch(1, B, at(2), limit=3)[op]
    with pytest.raises(PermissionError):
        room.delegate(key, B, op, 4, at(2))
    child = room.delegate(key, B, op, 2, at(2))
    q = "乙" if op is Use.SEARCH else ""
    with pytest.raises(PermissionError):
        room.inbox(child, B, at(2))
    with pytest.raises(PermissionError):
        room.delegate(child, B, op, 2, at(2))
    with pytest.raises(PermissionError):
        room.delegate(key, B, op, 2, at(2))
    with pytest.raises(PermissionError):
        room.use(child, A, op, at(2), q)
    assert room.use(key, B, op, at(2), q).numbers == (1,)
    with pytest.raises(PermissionError):
        room.use(key, B, op, at(2), q)
    assert room.use(child, B, op, at(2), q).numbers == (1,)
    assert room.use(child, B, op, at(2), q).numbers == (1,)
    with pytest.raises(PermissionError):
        room.use(child, B, op, at(2), q)


@pytest.mark.parametrize("op", [Use.CACHE, Use.LOG, Use.EXPORT])
def test_other_rights_cannot_be_delegated(room, op):
    key = room.switch(2, A, at(2))[op]
    with pytest.raises(PermissionError):
        room.delegate(key, A, op, 1, at(2))


def test_handover_cancels_child_across_topics_but_leaves_sibling_plan(room, tmp_path):
    old = room.switch(1, A, at(2))[Use.READ]
    old2 = room.switch(2, OTHER_TOPIC, at(2))[Use.CACHE]
    other = room.switch(3, OTHER_PLAN, at(2))[Use.READ]
    child = room.delegate(old, A, Use.READ, 2, at(2))
    room.seal(A, at(3))
    with Room(tmp_path) as admin:
        admin.handover(1, "A", 1, at(4))
        with pytest.raises(PermissionError):
            admin.handover(1, "A", 1, at(4))
    for key in (old, child):
        with pytest.raises(PermissionError):
            room.use(key, A, Use.READ, at(5))
    with pytest.raises(PermissionError):
        room.use(old2, OTHER_TOPIC, Use.CACHE, at(5))
    with pytest.raises(PermissionError):
        room.switch(1, replace(A, term=2), at(5))
    assert room.use(other, OTHER_PLAN, Use.READ, at(5)).notes == ("丙材料",)
    room.open_topic(1, 3, at(6), at(61))
    current = replace(A, term=2, topic=3)
    keys = room.switch(1, current, at(6))
    assert room.use(keys[Use.LOG], current, Use.LOG, at(6)) == Response()
    for op in (Use.READ, Use.SEARCH, Use.CACHE, Use.EXPORT):
        assert (
            room.use(keys[op], current, op, at(6), "甲" if op is Use.SEARCH else "") == Response()
        )
    assert room.use(keys[Use.LOG], current, Use.LOG, at(6)).actions == (
        "log",
        "read",
        "search",
        "cache",
        "export",
    )
    assert room.close_topic(1, 1, at(60), LEDGERS[0])[0].term == 1


def test_same_second_sequence_relay_is_explicit_not_a_fetch_and_late_cannot_mutate(room):
    read = room.switch(1, B, at(2))[Use.READ]
    room.seal(A, at(5))
    with pytest.raises(PermissionError):
        room.intervene(A, "B", SIGNAL, at(5))
    room.intervene(B, "A", SIGNAL, at(5))
    room.intervene(B, "A", SIGNAL, at(5))
    with pytest.raises(ValueError):
        room.intervene(B, "A", "不同", at(5))
    with pytest.raises(PermissionError):
        room.intervene(B, "B", SIGNAL, at(5))
    (receipt,) = room.inbox(read, B, at(5))
    assert (receipt.summary, receipt.source, receipt.recipient, receipt.at, receipt.until) == (
        SIGNAL,
        "A",
        "B",
        second(at(5)),
        second(at(60)),
    )
    assert SIGNAL not in repr(receipt)
    assert room.use(read, B, Use.READ, at(5)).notes == ("乙仅供乙组",)
    room.seal(B, at(5))
    for call, args in [
        (room.seal, (B,)),
        (room.add_note, (B, "未获许可")),
        (room.intervene, (B, "A", "补录")),
    ]:
        with pytest.raises(PermissionError):
            call(*args, at(5))
    with pytest.raises(PermissionError):
        room.seal(C, at(6))
    with pytest.raises(PermissionError):
        room.close_topic(1, 1, at(59), LEDGERS[0])
    rows = room.close_topic(1, 1, at(60), LEDGERS[0])
    assert [s.comparable for s in rows] == [True, False, False]
    assert rows[1].exposures == (receipt,)
    assert (rows[1].net_fen, rows[1].fee_fen, rows[2].fee_fen) == (-4500, 8, 2)
    with pytest.raises(ValueError):
        room.close_topic(1, 1, at(60), LEDGERS[1])
    assert room.close_topic(1, 1, at(61), LEDGERS[0]) == rows


def test_deadline_is_durable_even_if_first_reached_by_denied_operation(room, tmp_path):
    key = room.switch(1, A, at(59))[Use.READ]
    room.use(key, A, Use.READ, at(59))
    with pytest.raises(PermissionError):
        room.use(key, A, Use.READ, at(60))
    with Room(tmp_path) as later:
        with pytest.raises(ValueError):
            later.add_note(B, "不能倒退", at(59))
    with pytest.raises(PermissionError):
        room.intervene(B, "A", "不能追补", at(60))
    with pytest.raises(PermissionError):
        room.seal(A, at(60))
    with pytest.raises(ValueError):
        room.open_topic(1, 1, at(60), at(90))
    assert all(
        r.sealed is None and not r.exposures for r in room.close_topic(1, 1, at(60), LEDGERS[0])
    )


@pytest.mark.parametrize("value", [True, 0, -1, 1.0, 10001, "1"])
def test_types_and_bounds(room, value):
    for key in ("term", "topic", "plan"):
        with pytest.raises(ValueError):
            replace(B, **{key: value})
    with pytest.raises(PermissionError):
        room.switch(1, A, at(3), limit=value)


@pytest.mark.parametrize("value", [True, -1, 1.0, 1_000_001, "1"])
def test_ledger_rejects_bad_fees(room, value):
    with pytest.raises(ValueError):
        room.close_topic(1, 1, at(60), {"A": (0, 0), "B": (0, value), "C": (1, 2)})


def test_fee_is_not_a_topic_identifier(room):
    seats = room.close_topic(1, 1, at(60), {"A": (0, 0), "B": (0, 10_001), "C": (1, 1_000_000)})
    assert [s.fee_fen for s in seats] == [0, 10_001, 1_000_000]


@pytest.mark.parametrize(
    "bad", ["", " ", " before", "after ", "raw\ntext", "x\0y", "\u202etest", "x" * 513]
)
def test_invalid_inputs_no_partial_write(room, bad):
    key = room.switch(1, B, at(2))[Use.SEARCH]
    with pytest.raises(ValueError):
        room.add_note(B, bad, at(2))
    with pytest.raises(ValueError):
        room.intervene(B, "A", bad, at(2))
    with pytest.raises(PermissionError):
        room.use(key, B, Use.SEARCH, at(2), bad)


def test_topic_lifetime_and_clock_shape(room):
    with pytest.raises(ValueError):
        room.open_topic(1, 3, at(3), at(3))
    with pytest.raises(ValueError):
        room.open_topic(1, 3, at(3), at(86404))
    with pytest.raises(ValueError):
        room.open_topic(1, 3, at(3) + timedelta(microseconds=1), at(60))


def test_concurrent_switch_only_last_station_survives_and_assessment_commits_once(room, tmp_path):
    rendezvous = Barrier(3)

    def compete(n):
        who = (A, B, OTHER_PLAN)[n]
        with Room(tmp_path) as r:
            ticket = r.switch(1, who, at(2))[Use.READ]
            rendezvous.wait(timeout=10)
            try:
                hits = r.use(ticket, who, Use.READ, at(3)).notes
            except PermissionError:
                hits = None
            rendezvous.wait(timeout=10)
            try:
                rows = r.close_topic(1, 1, at(60), LEDGERS[n])
            except ValueError:
                rows = None
            return n, hits, rows

    with ThreadPoolExecutor(max_workers=3) as pool:
        outcomes = list(pool.map(compete, range(3)))
    ((n, hits),) = [(n, h) for n, h, _ in outcomes if h]
    assert hits == (("甲仅供甲组", "甲的第二条"), ("乙仅供乙组",), ("丙材料",))[n]
    ((index, rows),) = [(n, r) for n, _, r in outcomes if r]
    assert room.close_topic(1, 1, at(60), LEDGERS[index]) == rows
