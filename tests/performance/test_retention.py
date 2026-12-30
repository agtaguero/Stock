"""Synthetic counter and timing controls. Nothing here represents a real memory measurement."""

import csv
import io
import json

import pytest

from . import retention as r


def fixture(condition="observe", n=40, skew=0):
    full = n == 1200
    every = 300 if full else 20
    rows = [
        dict(
            kind="setup",
            jobs=n,
            every=every,
            condition=condition,
            version=0,
            rows=4000,
            fields=5,
            bytes=350376,
            step=20,
        )
    ]
    elapsed = skew

    def put(kind, index, pause=30, **extra):
        nonlocal elapsed
        elapsed += pause * 1000
        counters = dict.fromkeys(r.COUNTERS, 32)
        rows.append(dict(kind=kind, index=index, elapsed_us=elapsed, **counters, **extra))

    put("base", 0, collect=True, request_us=4300)
    for i in range(20, n + 1, 20):
        put("read", i, times=list(range(100, 120)))
        if i % every == 0:
            put("paused", i, 5000 if full else 250)
            put("action", i, collect=condition == "collect", request_us=150)
            put("settled", i, 10000 if full else 250)
    put("idle", n, 45000 if full else 500)
    put("final", n, collect=True, request_us=1500)
    put("post", n, 1000 if full else 250)
    rows.append(
        dict(kind="complete", jobs=n, checkedRows=n * 4000, checkedFields=n * 20000, editions=0)
    )
    return rows


def test_distinct_rearming_actions_and_replay_sizes():
    for label in ("observe", "collect"):
        for n in (40, 1200):
            trial = fixture(label, n)
            d = r.validate(trial)
            assert d["completed"] == (n == 1200)
            assert d["condition"] == label and len(d["groups"]) == (4 if n == 1200 else 2)
            assert d["times_us"]["n"] == n
            assert d["groups"][-1]["heapKiB"] == [32] * 4
            assert d["endpoints"]["nodes"] == [32] * 4
            assert d["final_request_us"] == 1500


@pytest.mark.parametrize(
    ("kind", "patch"),
    [
        ("setup", dict(version=False)),
        ("setup", dict(bytes=501)),
        ("setup", dict(every=40)),
        ("setup", dict(condition="invalid")),
        ("setup", dict(rows=3999)),
        ("base", dict(collect=False)),
        ("read", dict(times=[100] * 19)),
        ("read", dict(times=[100] * 19 + [0])),
        ("read", dict(times=[10000] * 20)),
        ("paused", dict(rendererKiB=40)),
        ("paused", dict(allocatedKiB=0)),
        ("read", dict(heapKiB=33)),
        ("paused", dict(index=25)),
        ("paused", dict(elapsed_us=60001)),
        ("action", dict(collect=0)),
        ("action", dict(collect=True)),
        ("action", dict(request_us=99999)),
        ("settled", dict(nodes=True)),
        ("settled", dict(kind="post")),
        ("final", dict(collect=False)),
        ("idle", dict(path="not a field")),
        ("post", dict(processes=1)),
        ("complete", dict(checkedFields=799999)),
        ("complete", dict(editions=1)),
    ],
)
def test_reject_partial_or_inconsistent_data(kind, patch):
    fixture_rows = fixture()
    next(t for t in fixture_rows if t["kind"] == kind).update(patch)
    with pytest.raises(ValueError):
        r.validate(fixture_rows)


def test_replay_refuses_absent_reordered_or_incorrect_records(tmp_path):
    rows = fixture(n=1200)
    for trial in [
        [],
        rows[:-1],
        rows[:-3] + rows[-2:],
        rows + rows[-1:],
        [rows[0], *reversed(rows[1:-1]), rows[-1]],
    ]:
        with pytest.raises(ValueError):
            r.validate(trial)

    def save(name, data):
        (tmp_path / (name + ".jsonl")).write_text("".join(json.dumps(row) + "\n" for row in data))
        (tmp_path / (name + ".json")).write_text(json.dumps(r.validate(data)))

    for i, (name, mode) in enumerate(r.ORDER.items()):
        save(name, fixture(mode, 1200, i))
    stream = io.StringIO()
    r.export(tmp_path, stream)
    stream.seek(0)
    data = list(csv.DictReader(stream))
    assert len(data) == 4 * 76
    assert len([row for row in data if row["kind"] == "action" and row["collect"] == "True"]) == 8
    save("a2", fixture(n=1200))
    with pytest.raises(ValueError, match="reused"):
        r.export(tmp_path, io.StringIO())
    save("a2", fixture("collect", 1200, 9))
    with pytest.raises(ValueError, match="wrong run"):
        r.export(tmp_path, io.StringIO())
    save("a2", fixture())
    with pytest.raises(ValueError, match="wrong run"):
        r.export(tmp_path, io.StringIO())
