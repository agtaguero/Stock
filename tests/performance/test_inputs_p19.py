"""Small generated counters, no real profile or GUI needed."""

import json
from hashlib import sha256
from pathlib import Path
from typing import Any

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
        row: dict[str, Any] = dict(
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
            if method == "native":
                row["confirmations"] = [1] * 6
        if phase == "idle":
            row["updates"] = [[i + 9, (origin + i * 1000) * 1000] for i in range(30)]
        if phase == "closed" or (phase == "idle" and (cycle - 1) % 4 == 0):
            row["pickers"] = {
                **dict.fromkeys(PICKERS, 0),
                "observed": (cycle + 3) // 4,
                "heapKiB": 3200,
                "documents": 3,
                "nodes": 58,
                "listeners": 10,
            }
        rows.append(row)
    return rows


def get(rows, phase, cycle):
    return next(r for r in rows if r["phase"] == phase and r["cycle"] == cycle)


def test_reconcile_without_smoothing_gaps_misses_or_restarts():
    rows = example()
    get(rows, "review", 13)["confirmations"][5] = 2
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
    assert result["second_open"] == [[13, 6]]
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
        lambda rows: get(rows, "review", 5).pop("confirmations"),
        lambda rows: get(rows, "review", 17).update(confirmations=[1, 2]),
        lambda rows: get(rows, "review", 21).update(confirmations=[2, 2, True, 1, 1, 1]),
        lambda rows: get(rows, "review", 25).update(confirmations=[1, 2, 1, 1, 1, 3]),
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


def test_inline_does_not_claim_native_open():
    rows = example("p19-inline")
    assert summary(rows, "p19-inline")["second_open"] == []
    get(rows, "review", 1)["confirmations"] = [1] * 6
    with pytest.raises(ValueError):
        summary(rows, "p19-inline")


def test_full_batch_1_matches_the_original_four_traces():
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance/batch1"
    original = {
        "p18-native": "4323b2a1dcc3758711f7b7986d102a8dfbfbcb3265bec42e57ceb20ff5e821d8",
        "p18-inline": "e1a57d5e65ab5a54286a7b138ab86a777ff5510b44be456e0e0d6179021642d1",
        "p19-native": "8afe499db572ce5e105dc94732def9f43f65fbeffdfaf439fdd19f88f8bc527e",
        "p19-inline": "f1d60f893b094914a1ce78f8e6d1e2309b7aa11314b4b96a761ff3d46b615f12",
    }
    checked = report(folder)
    assert {name: row["sha256_jsonl"] for name, row in checked.items()} == original
    assert len(set(original.values())) == 4
    for row in checked.values():
        assert (row["cycles"], row["secondary"], row["restarts"], row["reviews"]) == (
            480,
            96,
            24,
            120,
        )
        assert row["ms"] >= DURATION * 1000 - 5
        assert row["switch_us"]["count"] == 960
        assert row["first_us"]["count"] == row["last_us"]["count"] == 120


def test_full_batch_2_matches_the_original_four_traces():
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance/batch2"
    original = {
        "p18-native": "8f05ebf113c72d25344ba3db9360f0a60e22b90c210e10c9f6afef117e2c69e3",
        "p18-inline": "f580c660f198c8536f3f1e5c5977b57bb97461f2107bafc68652ef19bdd72ae6",
        "p19-native": "4b76b3471cf2626808bf6641c7c311332ef5c2b00ffd4624c3b121e942dfee8c",
        "p19-inline": "43c928b1d83f7b71216aa72451c534d42db5342a5b80f3b03f850e56a50b644b",
    }
    checked = report(folder)
    assert {name: row["sha256_jsonl"] for name, row in checked.items()} == original
    assert len(set(original.values())) == 4
    for row in checked.values():
        assert (row["cycles"], row["secondary"], row["restarts"], row["reviews"]) == (
            480,
            96,
            24,
            120,
        )
        assert row["ms"] >= DURATION * 1000 - 5
        assert row["switch_us"]["count"] == 960
        assert row["first_us"]["count"] == row["last_us"]["count"] == 120


def test_initial_interruption_remains_separate():
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance/attempt0"
    original = {
        "p18-inline": "4f56641fd12fc5c201247a2a1b1287eaeec9119a75a90a15ae3b18275260a8c0",
        "p18-native": "fde3f3d14a39233ecdc7d393f1d4da81df242acadf4820bbfddf128ecc2538a8",
        "p19-inline": "5c2db0fe6fa6a9457f30b4f8be810e27004be7b6c869ee60b530e12c8a8efff9",
        "p19-native": "ec8368b470ecd3e7b3029f8d98fff3b297dd8e98bb0ed2edddf020b6bde99291",
    }
    for group in TRIALS:
        rows = read(folder / f"{group}.jsonl.gz")
        assert sha256(serialize(rows)).hexdigest() == original[group]
        assert rows[-1]["phase"] != "closed"
        with pytest.raises(ValueError):
            summary(rows, group)


def test_lost_execution_sessions_are_not_complete_trials():
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance/attempt1"
    hashes = {
        "p18-native": "05b7230d05322f6ec60e568924489ae3abd52f9b1fe4643c034be73df70b7629",
        "p18-inline": "d0cae2a39312189fe04f5f24a34e519115e421ba8b48f7f69a3df867857beb87",
        "p19-native": "867aa54491e684abd6a15ae25fdd24ae8d1f4ddae21e16c0f21dc685ab226947",
        "p19-inline": "09cce175202127b2d6f6f19b397231f37a24e7d9f150b82c876b64dc652e9c94",
    }
    for group, (_, method) in TRIALS.items():
        rows = read(folder / f"{group}.jsonl.gz")
        assert sha256(serialize(rows)).hexdigest() == hashes[group]
        assert rows[-1]["phase"] == "playing"
        assert rows[-1]["cycle"] == (76 if method == "native" else 75)
        assert sum(row["phase"] == "review" for row in rows) == 19
        with pytest.raises(ValueError):
            summary(rows, group)


def test_host_restart_after_four_hours_cannot_be_counted_as_eight_hours():
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance/attempt2"
    hashes = {
        "p18-native": "e74cdcd2100ff8386400dc57fc6bdbd5b2b01804e2b6b8b24fbc7352c11d2a16",
        "p18-inline": "14e9282c869f2fd9630d6206178d28cc828cfdb42b8906998fc05ca4414644b0",
        "p19-native": "7d3cb3784cfdc1caa0689cfb42f2f3bc70b77f3ab802ead29a5075607de6dbe9",
        "p19-inline": "f1abbc5bc7f77ae3d06c44f06e8a5b0243b89c840508ea4840120d981f1c066a",
    }
    for group, (_, method) in TRIALS.items():
        rows = read(folder / f"{group}.jsonl.gz")
        assert sha256(serialize(rows)).hexdigest() == hashes[group]
        assert rows[-1]["phase"] == "playing"
        expected = 252 if method == "native" else 251
        assert rows[-1]["cycle"] == expected + 1
        assert sum(row["phase"] == "idle" for row in rows) == expected
        assert sum(row["phase"] == "review" for row in rows) == 63
        with pytest.raises(ValueError):
            summary(rows, group)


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
