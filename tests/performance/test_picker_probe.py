"""No conclusions about retention are hardcoded in the measurement checks."""

import csv
import io
import json

import pytest

from . import picker_probe as probe


def sample(folder, alter=lambda rows: None):
    for i, (name, mode) in enumerate(probe.ORDER.items()):
        rows = []
        for stage, n in probe.STEPS:
            kept = n if mode == "held" and stage == "closed" else 0
            rows.append(
                dict(
                    method=mode,
                    stage=stage,
                    pairs=n,
                    observed=n,
                    held=kept,
                    present=kept,
                    attached=0,
                    dialogs=0,
                    documents=1,
                    nodes=1300 + i,
                    listeners=400,
                    heapKiB=5120,
                )
            )
        rows.append(dict(kind="closed", pairs=12, editions=0))
        if name == "c":
            alter(rows)
        (folder / (name + ".jsonl")).write_text("".join(json.dumps(row) + "\n" for row in rows))


def test_complete_csv_and_unexpected_residual_are_both_recorded(tmp_path):
    sample(tmp_path, lambda rows: rows[-2].update(present=3))
    buf = io.StringIO()
    probe.export(tmp_path, buf)
    records = list(csv.DictReader(io.StringIO(buf.getvalue())))
    assert len(records) == 20
    assert records[11]["stage"] == "released" and records[11]["present"] == "3"
    assert records[12]["run"] == "b2"
    (tmp_path / "b2.jsonl").write_bytes((tmp_path / "b1.jsonl").read_bytes())
    with pytest.raises(ValueError):
        probe.observations(tmp_path)


@pytest.mark.parametrize(
    "alter",
    [
        lambda rows: rows.pop(1),
        lambda rows: rows[1].update(method="inline"),
        lambda rows: rows[1].update(present=3),
        lambda rows: rows[1].update(pairs=12),
        lambda rows: rows[1].update(attached=1),
        lambda rows: rows[2].update(listeners=False),
        lambda rows: rows[3].update(held=1),
        lambda rows: rows[3].update(note="extra"),
        lambda rows: rows[3].update(present=13),
        lambda rows: rows[4].update(editions=1),
        lambda rows: rows[4].update(editions=False),
    ],
)
def test_inconsistent_rows_are_rejected_before_writing(tmp_path, alter):
    sample(tmp_path, alter)
    buf = io.StringIO()
    with pytest.raises(ValueError):
        probe.export(tmp_path, buf)
    assert buf.getvalue() == ""


def test_two_observation_methods_keep_historical_output_and_count_each_review():
    trace = [
        dict(phase="start", references=True),
        *(dict(phase="idle", cycle=i) for i in range(1, 481)),
        dict(phase="end"),
        dict(phase="closed"),
    ]
    assert probe.soak_observations(trace) == {}
    for mode in ("buffer", "inline"):
        rows = [dict(row) for row in trace]
        rows[0]["picker"] = mode
        for i in range(1, 481, 5):
            n = 1 + i // 5
            rows[i]["pickers"] = dict(
                observed=n,
                held=0,
                present=n,
                attached=0,
                dialogs=0,
                documents=1,
                nodes=730,
                listeners=400,
                heapKiB=6000,
            )
        rows[-1]["pickers"] = dict(rows[476]["pickers"], present=11)
        result = probe.soak_observations(rows)["picker_observations"]
        assert result["method"] == mode and result["readings"] == 96
        assert result["after_end"]["present"] == 11
        for i, mutated in [
            (0, dict(rows[0], references=False)),
            (0, dict(rows[0], picker="held")),
            (1, trace[1]),
            (2, dict(rows[2], pickers=rows[1]["pickers"])),
            (10, dict(rows[10], picker=mode)),
            (11, dict(rows[11], pickers=dict(rows[11]["pickers"], observed=2))),
            (16, dict(rows[16], pickers=dict(rows[16]["pickers"], present=5))),
            (21, dict(rows[21], pickers=dict(rows[21]["pickers"], attached=1))),
            (26, dict(rows[26], pickers=dict(rows[26]["pickers"], dialogs=False))),
            (31, dict(rows[31], pickers=dict(rows[31]["pickers"], held=1))),
            (36, dict(rows[36], pickers=dict(rows[36]["pickers"], other=0))),
            (-1, trace[-1]),
        ]:
            changed = rows.copy()
            changed[i] = mutated
            with pytest.raises(ValueError):
                probe.soak_observations(changed)
