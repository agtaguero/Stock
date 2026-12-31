"""Small generated counters, no real profile or GUI needed."""

import json
from pathlib import Path

import pytest

from .inputs_p19 import (
    CADENCE,
    DETAILS,
    DURATION,
    FLAGS,
    PICKERS,
    TRIALS,
    phases,
    read,
    report,
    serialize,
    stats,
    summary,
    verify_summary,
)


def example(group="p18-native"):
    version, method = TRIALS[group]
    rows = []
    for cycle, phase in phases():
        origin = (cycle - 1) * 60_000 + 3000
        ready = cycle - int(phase == "playing")
        done = 0 if phase == "start" else 30 * ready
        elapsed = {
            "start": 2400,
            "playing": origin + 400,
            "multiple": origin + 32200,
            "review": origin + 35900,
            "idle": origin + 60000,
            "end": origin + 60100,
            "closed": origin + 61100,
        }
        row = dict(
            phase=phase,
            ms=elapsed[phase],
            cycle=cycle,
            ticks=done,
            secondary=(ready + 4) // 5,
            restarts=(ready + 19) // 20,
        )
        if phase != "closed":
            row.update(
                windows=1 + int(phase == "multiple"),
                subscriptions=int(phase == "playing"),
                processes=7,
                pssKiB=300000 + cycle,
                descriptors=304,
                threads=89,
                workerBusy=False,
            )
        if phase == "start":
            row.update(dict.fromkeys(FLAGS, True))
            row.update(
                version=version, picker=method, reviewEvery=4, duration=DURATION, cadence=CADENCE
            )
        if phase == "playing":
            row.update(began=origin, switches=[85000, 40000])
        if phase == "review":
            row.update(DETAILS)
            row["queries"] = [800000, 57000]
        if phase == "idle":
            row["updates"] = [[i + 9, (origin + i * 1000) * 1000] for i in range(30)]
        if phase == "closed" or (phase == "idle" and (cycle - 1) % 4 == 0):
            row["pickers"] = dict.fromkeys(PICKERS, 0)
            row["pickers"].update(
                observed=(cycle + 3) // 4, heapKiB=3200, documents=3, nodes=58, listeners=10
            )
        rows.append(row)
    return rows


def get(rows, phase, cycle):
    return next(r for r in rows if r["phase"] == phase and r["cycle"] == cycle)


def test_reconcile_without_smoothing_gaps_misses_or_restarts():
    rows = example()
    get(rows, "idle", 1)["updates"].pop(1)
    get(rows, "idle", 2)["updates"][1][1] += 500000
    get(rows, "idle", 3)["updates"][1][1] += 250000
    result = summary(rows, "p18-native")
    assert (result["cycles"], result["restarts"], result["secondary"], result["reviews"]) == (
        480,
        24,
        96,
        120,
    )
    assert result["resources"]["pssKiB"]["delta"] == 445
    assert result["resources"]["pssKiB"]["earlier_delta"] == 439
    assert result["first_us"]["count"] == result["last_us"]["count"] == 120
    assert result["switch_us"]["count"] == 960
    normal, restart = result["normal_intervals_us"], result["restart_intervals_us"]
    assert normal["long"] == [[2, 9, 10, 1500000]] and normal["over1500ms"] == 0
    assert restart["long"] == [[1, 9, 11, 2000000]] and restart["over1500ms"] == 1
    assert normal["count"] == 456 * 29 and restart["count"] == 24 * 29 - 1
    assert restart["missed"] == [[1, 10]] and not normal["missed"]
    assert stats(list(range(1, 101))) == dict(count=100, median=50.5, p95=95, p99=99, max=100)


@pytest.mark.parametrize(
    "alter",
    [
        lambda rows: rows.pop(6),
        lambda rows: rows[-1].update(ms=1),
        lambda rows: rows[0].update(version="1.0.0-alpha.1.p1.9"),
        lambda rows: rows[0].update(references=1),
        lambda rows: rows[0].update(picker="inline"),
        lambda rows: rows[-1]["pickers"].update(observed=119),
        lambda rows: rows[-1]["pickers"].update(attached=1),
        lambda rows: get(rows, "idle", 45).update(subscriptions=1),
        lambda rows: get(rows, "idle", 460).update(ms=459 * 60000 + 48000),
        lambda rows: get(rows, "playing", 401).update(restarts=21),
        lambda rows: get(rows, "playing", 49).update(switches=[True, 23]),
        lambda rows: get(rows, "idle", 31)["updates"][1].__setitem__(1, 0),
        lambda rows: get(rows, "idle", 71)["updates"][1].__setitem__(0, 9),
        lambda rows: get(rows, "review", 1).update(queries=[1050]),
        lambda rows: get(rows, "review", 5).update(path="not-for-export"),
        lambda rows: get(rows, "review", 9).update(statementRows=2),
        lambda rows: get(rows, "multiple", 11).update(windows=1),
        lambda rows: get(rows, "start", 0).update(workerBusy=True),
    ],
)
def test_reject_partial_or_privacy_unsafe_records(alter):
    rows = example()
    alter(rows)
    with pytest.raises(ValueError):
        summary(rows, "p18-native")


def test_only_export_the_four_named_records_and_recheck_summaries(tmp_path: Path):
    for key in TRIALS:
        (tmp_path / f"{key}.jsonl").write_bytes(serialize(example(key)))
    (tmp_path / "private.jsonl").write_text('{"ignore":true}\n')
    target = tmp_path / "export"
    actual = report(tmp_path, target)
    assert set(actual) == set(TRIALS) and report(target) == actual
    assert sorted(p.name for p in target.iterdir()) == sorted(
        ["summary.json", *[k + ".jsonl.gz" for k in TRIALS]]
    )
    with pytest.raises(FileExistsError):
        report(tmp_path, target)
    actual["p19-native"]["reviews"] = 0
    (target / "summary.json").write_text(json.dumps(actual))
    with pytest.raises(ValueError, match="Summary"):
        report(target)


def test_refuse_repeated_keys_and_truncated_lines(tmp_path):
    file = tmp_path / "duplicate.jsonl"
    for data in (b'{"ticks":3,"ticks":2}\n', b'{"ticks":1}'):
        file.write_bytes(data)
        with pytest.raises(ValueError):
            read(file)


def test_counter_types_are_part_of_the_checked_record():
    correct = {"run": {"ticks": 1, "closed": True}, "later": [0, 1.0]}
    verify_summary(dict(reversed(list(correct.items()))), correct)
    for wrong in (
        {"run": {"ticks": True, "closed": 1}, "later": [0, 1.0]},
        {**correct, "later": [0, 1]},
        {**correct, "later": [False, 1.0]},
        {**correct, "later": [0, float("nan")]},
    ):
        with pytest.raises(ValueError):
            verify_summary(wrong, correct)
