"""Synthetic controls for shared-page accounting only."""

import csv
import io
import json

import pytest

from . import shared_pages as m


def fixture():
    rows = []
    for i in range(7):
        delta = i % 2 * 10
        for second in (5, 10):
            rows.append(
                dict(
                    phase=i,
                    other=bool(i % 2),
                    second=second,
                    ready_ms=13000 * i,
                    actual_ms=13000 * i + 1000 * second,
                    pss=500 - delta,
                    anon=400,
                    file=40,
                    shmem=60 - delta,
                    rss=640,
                    private=360 - delta,
                    shared=280 + delta,
                )
            )
    return rows + [dict(closed=True, instances=4, processes=7)]


def test_pair_same_offsets_across_separate_displays(tmp_path):
    rows = fixture()
    status = m.report(rows)
    assert [r["delta_kib"]["pss"] for r in status["changes"]] == [-10, -10, 10, 10] * 3
    assert all(r["delta_kib"]["rss"] == 0 for r in status["changes"])
    (tmp_path / "shared-pages.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    summary = tmp_path / "shared-pages.json"
    summary.write_text(json.dumps(status))
    buf = io.StringIO(newline="")
    m.export(tmp_path, buf)
    table = list(csv.DictReader(io.StringIO(buf.getvalue())))
    assert len(table) == 14 and table[2]["shmem_kib"] == "50" and table[-1]["other"] == "False"
    summary.write_text("{}")
    with pytest.raises(ValueError):
        m.export(tmp_path, io.StringIO())


@pytest.mark.parametrize(
    "edit",
    [
        lambda v: v.pop(),
        lambda v: v[2].update(phase=0),
        lambda v: v[3].update(second=5),
        lambda v: v[0].update(other=0),
        lambda v: v[-1].update(closed=1),
        lambda v: v[6].update(actual_ms=84000),
        lambda v: v[5].update(ready_ms=v[5]["ready_ms"] + 1),
        lambda v: v[4].update(ready_ms=21000, actual_ms=26000),
        lambda v: v[8].update(extra="unexpected"),
        lambda v: v[8].update(shared=123),
        lambda v: v[9].update(anon=True),
        lambda v: v[11].update(shmem=22),
        lambda v: v[7].update(private=500, shared=140),
    ],
)
def test_shifted_or_corrupt_snapshot_fails(edit):
    rows = fixture()
    edit(rows)
    with pytest.raises(ValueError):
        m.report(rows)
