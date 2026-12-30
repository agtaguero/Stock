"""Constructed counters only. Never deliver these values as measurements."""

import csv
import io
import json

import pytest

from . import file_lifetime as run


def trace(method="buffer", *, full=True, seed=0):
    n, step = (96, 12) if full else (4, 2)
    rows = [
        dict(
            kind="setup",
            level="full" if full else "trial",
            method=method,
            pairs=n,
            step=step,
            warmup=1,
            rows=40000,
            bytes=[940092, 1000092],
        )
    ]
    elapsed = seed

    def row(kind, i):
        nonlocal elapsed
        times = [1_000_000 + k + seed for k in range(step)] if kind == "batch" else []
        elapsed += sum(times) + 50_000
        if kind in ("idle", "settled"):
            elapsed += 30_000_000 if full else 1_000_000
        rows.append(
            dict(
                kind=kind,
                index=i,
                elapsed_us=elapsed,
                request_us=19_000 if kind in ("base", "collected") else 0,
                processes=7,
                threads=72,
                descriptors=302,
                pssKiB=220000 + seed + i,
                heapKiB=7000 + i,
                allocatedKiB=11000,
                backingKiB=1400,
                documents=1,
                nodes=768,
                listeners=377,
                main=[44000, 32000, 500, 11500],
                window=[68000 + i, 53000 + i, 7000, 8000],
                pair_us=times,
            )
        )

    row("base", 0)
    for i in range(step, n + 1, step):
        row("batch", i)
    for name in ("idle", "collected", "settled"):
        row(name, n)
    rows.append(dict(kind="closed", pairs=n, editions=0))
    return rows


def test_table_is_bound_to_all_four_fresh_windows(tmp_path):
    def put(name, method, i):
        values = trace(method, seed=i)
        (tmp_path / (name + ".jsonl")).write_text("".join(json.dumps(r) + "\n" for r in values))
        result = run.validate(values)
        assert result["completed"] and result["time_us"]["n"] == 96
        assert result["peak_pss_kib"] == 220096 + i
        assert result["window_kib"] == [68000, 68096, 68096, 68096]
        assert result["dom_delta"] == {"documents": 0, "nodes": 0, "listeners": 0}
        (tmp_path / (name + ".json")).write_text(json.dumps(result))

    for index, (name, method) in enumerate(run.ORDER.items()):
        put(name, method, index)
    out = io.StringIO(newline="")
    run.export(tmp_path, out)
    table = list(csv.DictReader(io.StringIO(out.getvalue())))
    assert len(table) == 48 and table[0]["run"] == "a1" and table[-1]["run"] == "a2"
    assert table[12]["method"] == "path" and table[12]["kind"] == "base"
    assert table[24]["window_anon_kib"] == "53000"
    assert table[-1]["window_pss_kib"] == "68096"
    put("b2", "path", 1)
    with pytest.raises(ValueError):
        run.export(tmp_path, io.StringIO())
    put("b2", "buffer", 9)
    with pytest.raises(ValueError):
        run.export(tmp_path, io.StringIO())
    put("b2", "path", 9)
    (tmp_path / "a2.json").write_text("{}")
    with pytest.raises(ValueError):
        run.export(tmp_path, io.StringIO())


@pytest.mark.parametrize("method", ["buffer", "path"])
def test_trial_does_not_count(method):
    stats = run.validate(trace(method, full=False))
    assert stats["completed"] is False and stats["pairs"] == 4


@pytest.mark.parametrize(
    "edit",
    [
        lambda v: v.pop(),
        lambda v: v.pop(4),
        lambda v: v[0].update(level="trial"),
        lambda v: v[0].update(method="neither"),
        lambda v: v[0].update(warmup=True),
        lambda v: v[0].update(bytes=[1000092, 940092]),
        lambda v: v[-1].update(editions=False),
        lambda v: v[-1].update(editions=1),
        lambda v: v[2].update(index=0),
        lambda v: v[2].update(processes=8),
        lambda v: v[3].update(value="never emit input"),
        lambda v: v[1].update(request_us=0),
        lambda v: v[3].update(request_us=2),
        lambda v: v[2]["pair_us"].pop(),
        lambda v: v[2]["pair_us"].__setitem__(1, True),
        lambda v: v[3]["pair_us"].__setitem__(1, 100_000_000),
        lambda v: v[4].update(elapsed_us=1),
        lambda v: v[-4].update(elapsed_us=v[-5]["elapsed_us"] + 1000),
        lambda v: v[-2].update(elapsed_us=v[-3]["elapsed_us"] + 1000),
        lambda v: v[-3].update(kind="idle"),
        lambda v: v[1].update(window=[100, 97, 3]),
        lambda v: v[1].update(main=[100, 5, 1, 80]),
        lambda v: v[1].update(heapKiB=50000),
        lambda v: v[-2].update(pssKiB=4000),
    ],
)
def test_invalid_samples_fail_closed(edit):
    rows = trace()
    edit(rows)
    with pytest.raises(ValueError):
        run.validate(rows)
