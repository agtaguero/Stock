import json
from hashlib import sha256
from pathlib import Path

import pytest

from .render_entry import PAIRS, analyze


def records():
    a = dict(entry=2000, scripts=3000, styles=1000, asar=5000)
    b = dict(entry=1400, scripts=2000, styles=1000, asar=4000)
    rows = [dict(kind="header", commit="e" * 40, pairs=24, a=a, b=b)]
    for i in range(25):
        for arm in "ab" if i == 0 else ("ab", "ba", "ba", "ab")[(i - 1) % 4]:
            n = 80 if not i else 100 + i - (arm == "b")
            rows.append(
                dict(
                    kind="launch" if i else "init",
                    pair=i,
                    arm=arm,
                    load=n,
                    welcome=20,
                    search=10,
                    total=n + 30,
                    quote=50,
                    through=n + 90,
                    dcl=n - 1,
                    content=None if i == 3 else n,
                )
            )
    rows.append(dict(kind="end", pairs=24))
    return rows


def test_init_is_separate_and_appearance_only_counts_pairs():
    record = analyze(records())
    assert record["first"]["a"]["load"] == 80
    assert record["microseconds"]["content"]["n"] == PAIRS - 1
    metric = record["microseconds"]["load"]
    assert metric["faster"] == 24 and metric["delta"] == -1
    assert metric["a"] == {"median": 112.5, "p95": 123, "max": 124}
    assert record["microseconds"]["search"]["equal"] == 24


@pytest.mark.parametrize(
    "edit",
    [
        lambda r: r.pop(),
        lambda r: r[2].update(arm="a"),
        lambda r: r[5].update(load=False),
        lambda r: r[8].update(total=-1),
        lambda r: r[6].update(content=0),
        lambda r: r[18].update(through=8),
        lambda r: r[1].update(kind="launch"),
        lambda r: r[2].update(note="private"),
        lambda r: r[0]["b"].update(styles=101),
        lambda r: r[0].update(commit="private"),
        lambda r: r[12].update(pair=30),
    ],
)
def test_incomplete_or_unexpected_records_fail(edit):
    rows = records()
    edit(rows)
    with pytest.raises(ValueError):
        analyze(rows)


@pytest.mark.parametrize(
    ("run", "digest", "total", "through", "first", "peak"),
    [
        (
            1,
            "fc542ded23ee67b3d1ae1cd4f9804d6ea001cd9a9192515ce3bf96cbaa427298",
            (-13897.5, 17),
            (-8882.5, 15),
            (-14000, 16),
            1554351,
        ),
        (
            2,
            "c800376815878b8330224735e65fde18a52fb1ed61521425812912bc70a89359",
            (-18838, 20),
            (-22099, 19),
            (-12000, 18),
            1274776,
        ),
        (
            3,
            "5432f669d5eeffcf4ba073f32b1df4c07a188e3860b1e87a204d9a8271ea996d",
            (-5535, 14),
            (-6061, 13),
            (-8000, 16),
            1206322,
        ),
    ],
)
def test_independent_archived_renderer_pairs(run, digest, total, through, first, peak):
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
    raw = (folder / f"view-{run}.jsonl").read_bytes()
    assert sha256(raw).hexdigest() == digest
    rows = [json.loads(line) for line in raw.splitlines()]
    assert rows[0]["commit"] == (
        "6cfdbb3117fbf0297e45bc1f3053a79702d2b3e4"
        if run == 3
        else "bf1aec2d2062d8141b350b2c73c6f15750ec2045"
    )
    metrics = analyze(rows)["microseconds"]
    assert rows[0]["a"] == dict(entry=1165130, scripts=1755043, styles=232993, asar=2462509)
    assert rows[0]["b"] == dict(entry=541931, scripts=873704, styles=232993, asar=1581150)
    for field, (delta, faster) in zip(
        ("total", "through", "content"), (total, through, first), strict=True
    ):
        measure = metrics[field]
        assert measure["n"] == PAIRS
        assert (measure["delta"], measure["faster"]) == (delta, faster)
    assert metrics["total"]["b"]["max"] == peak
    if run == 1:
        assert [s["pair"] for s in rows[3:-1] if s["total"] == peak] == [8]
