"""Independent integer reference for the offline receipt/print cross-check."""

import base64
import hashlib
import itertools
from collections import Counter

import pytest

from .receipt_window import PAGE, render, report


@pytest.fixture(scope="module")
def replay():
    return report()


def test_local_only_and_reproducible(replay):
    page = render(replay)
    assert PAGE.read_bytes() == page.encode()
    script = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert page.count("<script") == page.count("</script>") == 1
    assert f"script-src 'sha256-{digest}'" in page
    assert all(
        f"{p} 'none'" in page for p in ("connect-src", "frame-src", "form-action", "img-src")
    )
    for token in ("__WINDOW_DATA__", "https://", "http://", "localStorage", "fetch(", "WebSocket"):
        assert token not in page


def _starts(seq, cut, channel):
    # Each tuple contains (delivery, time when BOTH observations have been seen).
    evidence = []
    for allowed, delivery, first, second in ((0, 10, 0, 1), (1, 40, 2, 3)):
        if channel in (allowed, 2) and first in seq[:cut] and second in seq[:cut]:
            known = (45, 74, 75, 100)[max(seq.index(first), seq.index(second))]
            evidence.append((delivery, known))
    return [0] + [
        min((max(d + seconds, k) for d, k in evidence), default=None)
        for seconds in (60, 300, 900, 1800)
    ]


def _expect(start, when, delay, mode):
    if start is None:
        return "unproved"
    if start >= 1500:
        return "expired_plan"
    if when <= start:
        return "not_after_activation"
    if delay >= (1500 - when) * 1_000_000:
        return "expired"
    if mode in ("snapshot", "daily"):
        return "insufficient_evidence"
    if delay > 5_000_000:
        return "stale"
    return {
        "unknown": "unknown",
        "halted": "halted",
        "thin": "no_lot",
        "limit": "outside_limit",
        "print": "filled",
    }[mode]


def test_all_frozen_receipts_and_seconds(replay):
    assert replay["slots"] == [0, 45, 74, 75, 100]
    assert replay["events"] == (75, 101, 311, 341, 911, 941, 1495, 1499)
    assert replay["ages"] == (0, 1000000, 4999999, 5000000, 5000001, 60000000)
    assert replay["kinds"] == ("print", "snapshot", "daily", "unknown", "halted", "thin", "limit")
    weights = Counter()
    for observed, order in zip(replay["orders"], itertools.permutations(range(4)), strict=True):
        assert tuple(observed["order"]) == order
        for i, part in zip(range(5), observed["cuts"], strict=True):
            for j, vector in zip(range(3), part, strict=True):
                assert vector == _starts(order, i, j)
                assert all(t is None or type(t) is int for t in vector)
                weights.update(vector)
    grid = dict(replay["grid"])
    assert len(grid) == len(replay["grid"]) == 11
    assert set(grid) == set(weights)
    counts = Counter()
    for start, outcomes in grid.items():
        groups = itertools.product(replay["events"], replay["ages"], replay["kinds"])
        for args, index in zip(groups, outcomes, strict=True):
            want = _expect(start, *args)
            assert type(index) is int and 0 <= index < len(replay["codes"])
            assert replay["codes"][index] == want
            counts[want] += weights[start]
    assert sum(counts.values()) == 604_800
    assert counts == dict(zip(replay["codes"], replay["counts"], strict=True))
    assert counts["filled"] == 17_344


def test_receipt_order_and_one_microsecond(replay):
    def label(ready, event, age):
        column = (replay["events"].index(event) * 6 + replay["ages"].index(age)) * 7
        return replay["codes"][dict(replay["grid"])[ready][column]]

    assert label(74, 75, 5000000) == "filled"
    assert label(75, 75, 5000000) == "not_after_activation"
    assert label(74, 75, 5000001) == "stale"
    assert label(74, 1495, 4999999) == "filled"
    assert label(74, 1495, 5000000) == "expired"
    assert label(1810, 75, 0) == "expired_plan"
    assert label(None, 75, 0) == "unproved"
