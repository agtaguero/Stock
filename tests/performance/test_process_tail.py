"""Short fictional samples for the two-client Linux process counter check."""

import csv
import io
import json

import pytest

from . import process_tail as p
from .test_continuous import session
from .test_endurance_report import records


def fixture():
    rows = []
    for cycle in range(420, 480):
        review = cycle % 5 == 1
        prior = (cycle - 1) * 60_000
        for target in (45, 55):
            mixed = {
                "readings": {key: [100, 61, 30, 9] for key in p.ROLES},
                "changed": ["server"] if target == 45 and cycle in [421, 441, 461] else [],
            }
            mixed["readings"]["renderer"] = [100 + cycle, 61 + cycle, 30, 9]
            row = dict(
                cycle=cycle,
                target=target,
                prior_ms=prior,
                anchor_ms=prior + (40000 if review else 2000),
                offset_ms=target * 1000 + 10,
                phase="review" if review else "playing",
                mixed=mixed,
                bridge_state="present" if cycle < 470 else "absent",
                cost_us=10000,
            )
            if cycle <= 459:
                row["bridge"] = {
                    "readings": {key: [100, 61, 30, 9] for key in p.ROLES},
                    "changed": [],
                }
                row["sequence"] = (cycle - 1) * 60 + target - 3
            rows.append(row)
    return rows


def test_complete_observer_keeps_every_time_point_and_role(tmp_path):
    rows = fixture()
    d = p.report(rows)
    assert d["completed"] and d["readings"] == 200 and d["points"] == 120
    assert d["cost_us"] == 1_200_000 and d["max_offset_error_ms"] == 10
    assert len(d["blocks"]) == 10
    assert d["blocks"][0]["median_kib"]["tree"] == [1029.5, 795.5, 180, 54]
    assert d["blocks"][4]["median_kib"]["renderer"][0] == 569.5
    assert d["blocks"][6]["median_kib"]["renderer"][0] == 100
    assert sum(x["changes"]["server"] for x in d["blocks"]) == 3
    for stem, data in [
        ("process-tail", rows),
        ("soak", records(3)),
        ("bridge", session("bridge", 28200)),
    ]:
        (tmp_path / f"{stem}.jsonl").write_text("".join(json.dumps(e) + "\n" for e in data))
    summary = tmp_path / "process-tail.json"
    summary.write_text(json.dumps(d))
    stream = io.StringIO(newline="")
    p.export(tmp_path, stream)
    export = list(csv.DictReader(io.StringIO(stream.getvalue())))
    assert len(export) == 200 and export[0]["cycle"] == "420" and export[-1]["cycle"] == "479"
    assert export[0]["mode"] == "mixed" and export[0]["sequence"] == ""
    assert export[1]["sequence"] == "25182" and export[1]["mode"] == "bridge"
    assert export[1]["nearby_sequence"] == "25200"
    assert export[0]["bridge_state"] == "present" and export[-1]["bridge_state"] == "absent"
    assert export[1]["nearby_pss_kib"] == "230000"
    assert export[-1]["tree_pss_kib"] == "1079" and export[-1]["renderer_pss_kib"] == "579"
    assert export[-1]["renderer_file_kib"] == "30"
    summary.write_text("{}")
    with pytest.raises(ValueError, match="summary mismatch"):
        p.export(tmp_path, io.StringIO())


@pytest.mark.parametrize(
    "edit",
    [
        lambda v: v.pop(),
        lambda v: v.reverse(),
        lambda v: v[1].update(target=45),
        lambda v: v[0].update(pid=1),
        lambda v: v[0].update(bridge_state="absent"),
        lambda v: v[-1].update(bridge_state="present"),
        lambda v: v[-1].update(bridge_state="unknown"),
        lambda v: v[85].update(bridge_state="leaving"),
        lambda v: v[0].update(cost_us=True),
        lambda v: v[0].update(anchor_ms=v[0]["prior_ms"] + 45001, offset_ms=45000),
        lambda v: v[1].update(sequence=v[0]["sequence"]),
        lambda v: v[2].update(phase="playing"),
        lambda v: v[0].update(offset_ms=46600),
        lambda v: v[2].update(offset_ms=44999),
        lambda v: v[5].update(prior_ms=v[5]["prior_ms"] - 500),
        lambda v: v[80].update(bridge=v[0]["bridge"]),
        lambda v: v[0]["mixed"].update(changed=["server"]),
        lambda v: v[42]["mixed"].update(changed=[]),
        lambda v: v[10]["bridge"].update(changed=["main", "main"]),
        lambda v: v[10]["bridge"].update(changed=["server"]),
        lambda v: v[0]["mixed"]["readings"].pop("gpu"),
        lambda v: v[0]["mixed"]["readings"].update(server=[100, True, 50, 49]),
        lambda v: v[0]["mixed"]["readings"].update(main=[100, 50, 40, -1]),
        lambda v: v[0]["mixed"]["readings"].update(renderer=[100, 200, 0, 0]),
    ],
)
def test_dropped_timing_repeated_process_and_invalid_rollups_are_rejected(edit):
    rows = fixture()
    edit(rows)
    with pytest.raises(ValueError):
        p.report(rows)


def test_cross_check_with_existing_endurance_logs():
    boundary = fixture()
    boundary[100]["bridge_state"] = "leaving"
    assert p.samples(boundary)[-20]["bridge_state"] == "leaving"
    rows = fixture()
    reference = session("bridge", 28200)
    for row in rows[:2]:
        row["anchor_ms"] += 13
    # The counter table alone cannot establish the actual running session.
    assert p.report(rows)["completed"]
    with pytest.raises(ValueError):
        p.align(rows, records(3), reference)
    with pytest.raises(ValueError):
        p.align(fixture(), records(2), reference)
    with pytest.raises(ValueError):
        p.align(fixture(), records(3), session("display", 10072))


def test_allow_the_per_cycle_overhead_but_not_a_different_bridge_minute():
    # The endurance clock drifts by about 30s across 479 cycles. The independent
    # service keeps its one-second schedule throughout.
    rows = fixture()
    for row in rows:
        if "sequence" in row:
            row["sequence"] += 30
        row["prior_ms"] += 30_000
        row["anchor_ms"] += 30_000
    mixed = records(3)
    for row in mixed:
        if row["cycle"] >= 419 and row["cycle"] < 480:
            row["ms"] += 30_000
        if row["cycle"] == 480 and row["phase"] == "playing":
            row["ms"] += 30_000
    group = p.align(rows, mixed, session("bridge", 28200))
    assert abs(group[1]["sequence"] - group[1]["nearby_sequence"]) == 12
    for row in rows:
        if "sequence" in row:
            row["sequence"] -= 60
    with pytest.raises(ValueError):
        p.report(rows)
