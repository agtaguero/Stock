"""Use only invented outcomes, even on hosts that happen to expose a model port."""

import csv
import io
import json

import pytest

from . import model_abstention as panel
from . import model_abstention_report as report


def data(size, engine):
    records = []
    for turn, rule in enumerate(panel.plan(engine, size)):
        for i, c in enumerate(panel.CASES):
            row = c.target
            if c.kind == "repeated" and rule == "brief":
                row = "R1"
            if c.kind == "aliases" and rule == "count" and turn < 2:
                row = None
            records.append(
                dict(round=turn + 1, case=i + 1, reply=row, input=110, output=13, ms=10 + i)
            )
    return {"size": size, "engine": engine, "controls": panel.controls(), "records": records}


def test_grouped_abstention_outcomes_keep_failures_and_orders_separate(tmp_path):
    for size in panel.MODELS:
        for engine in panel.PORTS:
            file = tmp_path / f"{size}-{engine}.json"
            file.write_text(json.dumps(data(size, engine)))
    rows = report.collect(tmp_path)
    assert len(rows) == 1536
    result = report.report(rows)
    overall = result["all"]
    assert overall["brief"]["summary"]["correct"] == 192
    assert overall["brief"]["summary"]["guessed"] == 192
    assert overall["brief"]["summary"]["withheld"] == 384
    assert overall["count"]["kinds"]["aliases"]["invalid"] == 96
    assert overall["count"]["changed"] == 96
    assert overall["count"]["pairs"] == 384
    assert overall["comparison"] == {"both": 480, "brief_only": 96, "count_only": 192, "neither": 0}
    assert overall["count"]["p95_ms"] == 101
    assert sum(r["brief"]["summary"]["total"] for r in result["groups"].values()) == 768
    dst = io.StringIO()
    report.export(rows, dst)
    table = list(csv.reader(io.StringIO(dst.getvalue())))
    assert len(table) == 1537 and all(len(r) == 18 for r in table)
    assert sum(r[10] == "invalid" and r[9] == "" for r in table) == 96
    assert all(len(set(r[-4:])) == 3 for r in table if r[6] == "repeated")
    with pytest.raises(ValueError, match="missing"):
        report.report(rows[1:])


@pytest.mark.parametrize(
    "bad",
    [
        {"case": True},
        {"round": 2},
        {"input": 0},
        {"output": 129},
        {"ms": -1},
        {"ms": 45001},
        {"reply": "R5"},
        {"reply": "=1"},
        {"text": "keep private"},
    ],
)
def test_invalid_record_is_never_replayed(bad):
    raw = data("17", "ollama")
    raw["records"][0].update(bad)
    with pytest.raises(ValueError, match="invalid"):
        report.validate(raw, "ollama", "17")


def test_incomplete_reordered_and_mislabeled_panels_are_rejected():
    raw = data("06", "llamacpp")
    with pytest.raises(ValueError, match="model"):
        report.validate(raw, "llamacpp", "17")
    raw["records"].pop()
    with pytest.raises(ValueError, match="complete"):
        report.validate(raw, "llamacpp", "06")
    raw["controls"]["prompts"] = "other"
    with pytest.raises(ValueError, match="controls"):
        report.validate(raw, "llamacpp", "06")
