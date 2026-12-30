import csv
import json
from io import StringIO

import pytest

from .model_order_report import ENGINES, KEYS, QUARTETS, collect, counts, export, validate


def trial(size, engine, task):
    rows = [
        dict(
            pair=pair,
            expected_rows=case["expected"].copy(),
            status="ok",
            elapsed_ms=100,
            note="PRIVATE_TEXT",
        )
        for pair, case in enumerate(KEYS, 1)
    ]
    alias = "stock-local" if size == "06" else "stock-17"
    return dict(
        task=task,
        network="loopback",
        protocol=engine,
        model=alias + (":latest" if engine == "ollama" else ""),
        attempted_pairs=48,
        planned_pairs=48,
        accepted_controls=96,
        rejected_decoys=288,
        verified_pairs=48,
        failures={},
        rows=rows,
        verified_pair_ms=dict(median=100, p95=100),
        exact_label_controls=dict(unique=96, missing=96, ambiguous=96),
    )


def test_complete_counterbalanced_panel_with_flipped_results(tmp_path):
    for (size, engine), order in zip(ENGINES, QUARTETS, strict=True):
        for number, task in enumerate(order + order[::-1], 1):
            data = trial(size, engine, task)
            if number <= 4 and task == "one-name":
                data["rows"][0]["status"] = "citation"
                data["rows"][1]["status"] = "mismatch"
                data.update(verified_pairs=46, failures={"mismatch": 1, "citation": 1})
            (tmp_path / f"{size}-{engine}-{number}.json").write_text(json.dumps(data))
    panel = collect(tmp_path)
    summary = counts(panel)
    assert summary["tasks"]["one-name"]["flips"] == 8
    assert summary["tasks"]["one-name"]["engines"] == [94] * 4
    assert summary["tasks"]["one-name"]["status"] == dict(ok=376, citation=4, mismatch=4)
    assert summary["tasks"]["three-row"]["titles"] == [128] * 3
    assert summary["paired"]["one-name/one-row"] == [376, 0, 8, 0]
    stream = StringIO()
    export(panel, stream)
    assert "PRIVATE_TEXT" not in stream.getvalue()
    assert "\r" not in stream.getvalue() and stream.getvalue().endswith("\n")
    result = list(csv.reader(StringIO(stream.getvalue())))
    assert len(result) == 1537 and all(len(row) == 12 for row in result)
    assert sum(row[-2] == "行号不符" for row in result) == 4
    assert sum(row[-2] == "回执不符" for row in result) == 4


@pytest.mark.parametrize(
    "bad",
    [
        dict(exact_label_controls=dict(missing=96.0, unique=96, ambiguous=96)),
        dict(verified_pair_ms=dict(median=100, p95=101)),
        dict(verified_pairs=47),
        dict(network="off"),
        dict(task="three-row"),
    ],
)
def test_missing_controls_durations_or_wrong_order_rejected(bad):
    data = trial("06", "llamacpp", "one-name")
    with pytest.raises(ValueError):
        validate({**data, **bad}, "one-name", "06", "llamacpp")
