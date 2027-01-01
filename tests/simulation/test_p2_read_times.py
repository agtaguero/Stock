"""The observation sheet cannot create proof or a missing source order."""

from dataclasses import replace
from itertools import product
from typing import cast

import pytest

from services.simulation.p2_cases import CAPITALS, observation
from services.simulation.p2_cohort import CHANNELS, WAITS, Channel, Receipt, report
from services.simulation.p2_read_times import Note, Viewed, read_views, timing, trial, viewed_start
from tests.performance.p2_read_times import TARGET, reference, sample

PLANS, PRINTS, VIEWS = sample()
ALL = read_views(PLANS, PRINTS, VIEWS)


def test_registered_comparison():
    assert reference() == TARGET.read_text()
    r = trial(ALL, 200_000, 1, "both")
    s = r["summary"]["all"]
    assert (s["total"], s["base"], s["seen"], s["starts"], s["later"]) == (20, 10, 9, 11, 6)
    assert (s["phone"]["proofs"], s["email"]["proofs"]) == (13, 12)
    assert s["phone"]["seen"] == [10, 31, 70] and s["email"]["seen"] == [10, 46, 1285]
    assert r["fees"] == [12695, 10256] and r["final"] == [20298205, 20204544]
    row = r["rows"]
    assert row[8]["reason"] == "late" and row[17]["reason"] == "missing"
    assert row[11]["seen"]["filled"] == 100 and row[11]["base"]["filled"] == 1300
    assert row[10]["seen"]["via"] == "email" and row[10]["base"]["via"] == "phone"
    assert row[7]["seen"]["via"] == "both" and row[7]["seen"]["start"] == 90
    assert row[12]["reason"] == row[4]["reason"] == "unconfirmed"
    assert row[6]["seen"]["start"] == 100 and row[6]["seen"]["via"] == "email"


def independent(item: Viewed, mode: str, wait: int):
    # Walk a timeline second by second. No use of the production activation routine.
    p = item.plan
    possible = []
    for path in ("phone", "email"):
        r, n = getattr(p, path), getattr(item, path)
        if mode in ("both", path) and n and r.delivered is not None and r.known is not None:
            possible.append((path, r.delivered, r.known, n.recorded))
    if possible:
        for t in range(p.stop):
            ready = [name for name, a, k, v in possible if t - a >= 60 * wait and t >= k and t >= v]
            if ready:
                return t, ("both" if len(ready) == 2 else ready[0])
    return None, None


def mask(r: Receipt, note: Note | None) -> Receipt:
    if r.delivered is None:
        return r
    if note is None:
        return Receipt(None, None)
    assert r.known is not None
    return Receipt(r.delivered, max(note.recorded, r.known))


@pytest.mark.parametrize("capital,mode,wait", tuple(product(CAPITALS, CHANNELS, WAITS[1:])))
def test_each_start_and_full_path(capital, mode, wait):
    r = trial(ALL, capital, wait, mode)
    # Independently replay with delivery witnesses withheld until the matching note exists.
    other = tuple(
        replace(
            item.plan,
            phone=mask(item.plan.phone, item.phone),
            email=mask(item.plan.email, item.email),
        )
        for item in ALL
    )
    replay = report(other, capital, wait, mode)
    assert r["fees"][1] == replay["fees"] and r["final"][1] == replay["final"]
    for item, row, compare in zip(ALL, r["rows"], replay["rows"], strict=True):
        t, via = independent(item, mode, wait)
        c = row["seen"]
        assert (c["start"], c["via"]) == (t, via)
        assert (row["reason"] == "ready") == (t is not None)
        if t is not None:
            assert t >= row["base"]["start"]
            assert c == compare
        else:
            assert c["filled"] is c["ordered"] is None and not c["steps"]
            for field in ["cash", "held", "sellable", "value", "fees"]:
                assert c[field] == compare[field]
    for scope, s in r["summary"].items():
        assert s["total"] == (20 if scope == "all" else 10)
        assert s["seen"] - s["base"] == s["gained"] - s["lost"]
        for route in ("phone", "email"):
            a = s[route]
            assert a["source"] == a["proofs"] + a["failed"] + a["unknown"]
            assert a["matched"] + a["orphan"] == a["recorded"]
            assert a["matched"] + a["proofOnly"] == a["proofs"]


def test_one_second_boundaries_no_cross_route_substitution():
    # Includes a view before the proof is learned, and an unpaired paper note.
    cases = [
        (Receipt(None, None), None),
        (Receipt(None, None), Note(0, 0)),
        (Receipt(None, 1), None),
        (Receipt(0, 0), None),
        (Receipt(0, 0), Note(0, 0)),
        (Receipt(0, 62), Note(1, 2)),
        (Receipt(0, 61), Note(1, 60)),
        (Receipt(0, 61), Note(61, 62)),
        (Receipt(1, 1), Note(3, 61)),
        (Receipt(1, 1), Note(62, 62)),
        (Receipt(2, 5), Note(2, 2)),
    ]
    for (a, b), (c, d), mode in product(cases, cases, CHANNELS):
        item = Viewed(replace(ALL[0].plan, phone=a, email=c, stop=62), b, d)
        x, _ = viewed_start(item, 1, cast(Channel, mode))
        assert (x.ready, x.via) == independent(item, mode, 1)


def test_no_source_and_all_missing():
    sells = (ALL[1], ALL[3])
    r = trial(sells, 200_000, 1, "both")
    assert all(x["reason"] == "no_source_order" for x in r["rows"])
    for k, v in r["summary"].items():
        assert v["phone"]["source"] == 0 and v["email"]["extra"] is None
        assert v["total"] == (0 if k == "buy" else 2)
    missing = tuple(replace(i, phone=None, email=None) for i in ALL)
    result = trial(missing, 200_000, 1, "both")
    assert result["final"][1] == 20000000
    assert result["summary"]["all"]["missing"] == 13
    assert timing(list(missing), "phone")["seen"] is None


def test_print_on_same_second_and_missing_valuation():
    p = ALL[0].plan
    tape = tuple(observation(p.day, i, t, 2039, 3000) for i, t in enumerate([71, 72], 1))
    v = Viewed(replace(p, tape=tape, close=None), Note(30, 71), None)
    result = trial((v,), 200_000, 1, "both")
    row = result["rows"][0]
    assert row["base"]["filled"] == 600 and row["seen"]["filled"] == 300
    assert row["seen"]["steps"][0][0] == "not_after_activation"
    assert result["final"] == [None, None]


@pytest.mark.parametrize(
    ("old", "new"),
    [
        (b"S019", b"S018"),
        (b"P001", b"P002"),
        (b"P001,1", b"P001,2"),
        (b"01-04", b"01-05"),
        (b"68,70", b"68,"),
        (b"68,70", b"09,70"),
        (b"68,70", b"9,70"),
        (b"68,70", b"71,70"),
        (b"68,70", b"68,48601"),
        (b"68,70", b"68,0070"),
        (b"68,70", b"6.8,70"),
        (b"68,70", b",70"),
        (b"68,70", b"script,70"),
        (b"68,70", b"=12,70"),
        (b"P003,1,2027-01-06,,,,", b"P003,1,2027-01-06,20,21,,"),
        (b"email_seen_s", b"phone_seen_s"),
        (b"68,70", b"68,70,0"),
        (b"68,70", b"\xff,70"),
    ],
)
def test_atomic_rejection(old, new):
    assert old in VIEWS
    with pytest.raises(ValueError):
        read_views(PLANS, PRINTS, VIEWS.replace(old, new, 1))


def test_counts_order_windows_and_bad_inputs():
    assert read_views(PLANS, PRINTS, b"\xef\xbb\xbf" + VIEWS.replace(b"\n", b"\r\n")) == ALL
    for raw in [b"", VIEWS * 2000, VIEWS + b"\n", VIEWS.split(b"\n", 1)[0] + b"\n", VIEWS + VIEWS]:
        with pytest.raises(ValueError):
            read_views(PLANS, PRINTS, raw)
    for invalid in [0, True, 2, -1, 5.0]:
        with pytest.raises(ValueError):
            trial(ALL, 200_000, cast(int, invalid), "both")
    with pytest.raises(ValueError):
        viewed_start(ALL[0], 1, cast(Channel, "either"))


def test_constructed_notes_still_need_consistency():
    for seen, at in [(False, 0), (4, 3), (5, True), (-1, 0), (0, 48_601)]:
        with pytest.raises(ValueError):
            Note(seen, at)
    with pytest.raises(ValueError):
        replace(ALL[0], phone=Note(9, 11))
    with pytest.raises(ValueError):
        replace(ALL[2], email=Note(31, 31))
