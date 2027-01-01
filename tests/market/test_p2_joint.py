"""Invert the two synthetic clocks directly, without reading or sorting a CSV."""

import json
from collections import Counter
from datetime import datetime
from pathlib import Path

import pytest

from services.market import p2_joint as pair
from services.market.export_table import MAX_BYTES, TableError
from services.market.instruments import SHANGHAI
from services.market.p2_freshness import assess
from services.market.p2_freshness_demo import fixture
from services.market.p2_joint_demo import other, sample
from services.market.quote_evidence import COLUMNS

NOW = datetime(2025, 3, 28, tzinfo=SHANGHAI)
PERIODS = [
    (t, min(t + 900, end))
    for start, end in ((34200, 41400), (46800, 53820))
    for t in range(start, end, 900)
]
KEYS = (
    "neither",
    "left_only",
    "right_only",
    "different_reference",
    "left_newer",
    "right_newer",
    "price_difference",
    "equal",
)


def _expect(t, limit):
    if t in (34200, 46800):
        return "neither"
    a = (t - 1) // 2 * 2
    if 34320 <= a < 34500:
        a = 34318
    elif a in (37142, 52440):
        a -= 2
    b = (t - (2 if 46800 <= t <= 46860 else 1)) // 3 * 3
    if 34440 <= b < 34560:
        b = 34437
    left = a not in (36784, 49388) and not 48600 <= a < 48660 and t - a <= limit
    right = t - b <= limit and not (46800 <= t and b < 46800)
    if not left or not right:
        return "left_only" if left else "right_only" if right else "neither"
    if a == b:
        return "price_difference" if a == 46800 else "equal"
    return "left_newer" if a > b else "right_newer"


def _gap(buckets):
    return max(map(len, "".join("+" if k == "neither" else "-" for k in buckets).split("-")))


def _summary(buckets):
    stat = Counter(buckets)
    return {k: stat[k] for k in KEYS} | {"longest": _gap(buckets)}


def test_all_17538_grid_points_and_original_marginals(monkeypatch):
    expected = []
    profiles = []
    for step, limit in ((1, 5), (5, 10), (30, 30)):
        groups = [[_expect(t, limit) for t in range(a, b, step)] for a, b in PERIODS]
        buckets = sum(groups, [])
        expected.extend(buckets)
        total = _summary(buckets)
        total["longest"] = max(_gap(sum(groups[:8], [])), _gap(sum(groups[8:], [])))
        profiles.append({"step": step, "total": total, "spans": [_summary(g) for g in groups]})
    assert len(expected) == 17538
    observed = []
    before = pair._bucket

    def watch(a, b):
        observed.append(before(a, b))
        return observed[-1]

    monkeypatch.setattr(pair, "_bucket", watch)
    result = sample()
    assert observed == expected
    assert result["profiles"] == profiles
    for name, data in (("left", fixture()), ("right", other())):
        assert result[name] == assess(data, now=NOW)
    encoded = json.dumps(result)
    published = Path(__file__).resolve().parents[2] / "docs/evidence/p2/joint-clocks.json"
    demo = json.loads(published.read_bytes())
    for key in ("left", "right"):
        assert demo[key].pop("mode") == "synthetic"
    assert demo == result
    assert all(
        x not in encoded for x in ("SRC", "600667", "2025-03", "2062", "last_fen", "pre_close_fen")
    )


def _csv(source, *rows):
    lines = [COLUMNS]
    for t, overrides in rows:
        stamp = "2025-03-27T" + t + "+08:00"
        values = {
            "source_id": source,
            "symbol": "600667.SH",
            "trade_date": "2025-03-27",
            "event_at": stamp,
            "published_at": stamp,
            "received_at": stamp,
            "available_at": stamp,
            "last_fen": "2061",
            "pre_close_fen": "2010",
            "status": "trading",
            "adjustment": "raw",
        } | overrides
        lines.append(",".join(values.values()))
    return ("\n".join(lines) + "\n").encode()


BASE = ("09:30:00", {})


def _test(left, right):
    return pair.compare(_csv("SRC01", *left), _csv("SRC02", *right), now=NOW)["profiles"][0]


def test_order_swap_and_late_update_do_not_change_earlier_slots():
    front = [BASE, ("09:44:59", {}), ("09:30:00", {"available_at": "2025-03-27T09:46:00+08:00"})]
    back = [BASE, ("09:45:00", {}), ("09:46:00", {"pre_close_fen": "2001"})]
    prior = _test(front[:2], back[:2])
    later = _test(front, back)
    assert later["spans"][0] == prior["spans"][0]
    assert later == _test(front[::-1], back[::-1])
    flip = _test(back, front)
    assert later["total"]["left_only"] == flip["total"]["right_only"] == 1
    assert later["total"]["right_newer"] == flip["total"]["left_newer"] == 5
    assert later["total"]["equal"] == flip["total"]["equal"] == 6


def test_packaged_four_row_pair_compares_the_mismatch_only_at_second_four():
    root = Path(__file__).resolve().parents[2]
    a = (root / "apps/desktop/renderer/quotes/freshness-template.csv").read_bytes()
    b = (root / "docs/evidence/p2/joint-peer.csv").read_bytes()
    report = pair.compare(a, b, now=NOW)
    assert report["left"]["late"] == 1 and report["right"]["late"] == 0
    first, second, third = [p["total"] for p in report["profiles"]]
    assert first == {
        "neither": 14205,
        "left_only": 0,
        "right_only": 3,
        "different_reference": 0,
        "left_newer": 1,
        "right_newer": 3,
        "price_difference": 1,
        "equal": 7,
        "longest": 7189,
    }
    assert (second["price_difference"], second["equal"], second["right_newer"]) == (0, 2, 2)
    assert (third["price_difference"], third["equal"], third["right_newer"]) == (0, 1, 1)
    exact = pair.compare(a, b.replace(b"03.000001+", b"03.000000+"), now=NOW)
    assert exact["profiles"][0]["total"]["price_difference"] == 2


def test_one_microsecond_later_is_not_the_same_trade_even_at_the_same_price():
    report = _test([BASE], [("09:30:00.000001", {})])
    assert report["total"]["left_only"] == 1
    assert report["total"]["right_newer"] == 5
    assert report["total"]["equal"] == 0
    assert report["total"]["longest"] == 7194
    assert report["spans"][0]["longest"] == 894
    assert report["spans"][8]["longest"] == 900


def test_absent_all_day_does_not_span_lunch_and_never_confirms_suspension():
    report = _test([("09:30:00", {"status": "halted"})], [("09:30:00", {"published_at": ""})])
    assert report["total"]["neither"] == 14220
    assert report["total"]["longest"] == 7200
    assert report["spans"][-1]["longest"] == 720


def test_reference_disagreement_precedes_price_or_event_disagreement():
    r = _test(
        [BASE],
        [
            ("09:30:00", {"last_fen": "2062", "pre_close_fen": "2011"}),
            ("09:30:02", {"pre_close_fen": "2011"}),
        ],
    )
    assert r["total"]["different_reference"] == 6
    assert r["total"]["price_difference"] == r["total"]["right_newer"] == 0
    assert r["total"]["right_only"] == 2


def test_utc_and_delayed_duplicates_do_not_prejudge_prior_ticks():
    utc = ("09:30:00", {"event_at": "2025-03-27T01:30:00Z"})
    copy = ("09:30:00", {"available_at": "2025-03-27T09:30:03+08:00"})
    assert _test([BASE], [utc, copy])["total"]["equal"] == 3
    assert _test([BASE], [utc, copy])["total"]["left_only"] == 3
    assert _test([BASE], [utc, utc])["total"]["left_only"] == 6


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"\xff",
        b"x" * (MAX_BYTES + 1),
        _csv("SRC01", BASE),
        _csv("SRC02", BASE).replace(b"600667.SH", b"000001.SZ"),
        _csv("SRC02", BASE).replace(b"2025-03-27", b"2025-03-26"),
        _csv("SRC02", BASE).replace(b"last_fen,", b""),
        _csv("SRC02", BASE, ("09:30:35", {"source_id": "SRC03"})),
        _csv("SRC02", BASE, ("09:30:35", {"published_at": "2025-03-27T09:30:30+08:00"})),
    ],
)
def test_reject_mismatches_as_one_pair_without_reflecting_values(data):
    with pytest.raises(TableError) as exc:
        pair.compare(_csv("SRC01", BASE), data, now=NOW)
    assert all(key not in str(exc.value) for key in ("SRC", "600667", "2025-03", "000001", "09:30"))
