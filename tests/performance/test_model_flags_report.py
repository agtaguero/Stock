"""Score made-up receipts only. Keep invalid, abstention, and coincidental outcomes distinct."""

import csv
import io
import json
from dataclasses import replace

import pytest

from . import model_abstention as base
from . import model_flags as panel
from . import model_flags_report as score


def answers(engine="llamacpp", size="06", guess="truth"):
    rows = []
    for turn, rule in enumerate(panel.plan(engine, size), 1):
        for i, case in enumerate(panel.CASES, 1):
            answer = case.target if rule == "count" else panel.expected(case)
            if rule == guess or guess == "both":
                answer = "R0" if rule == "count" else "0000"
            rows.append(dict(round=turn, case=i, reply=answer, input=130, output=33, ms=turn * 2))
    return dict(engine=engine, size=size, controls=panel.controls(), records=rows)


def synthetic(method="truth"):
    return [
        r
        for size in base.MODELS
        for engine in base.PORTS
        for r in score.validate(answers(engine, size, method), engine, size)
    ]


def test_group_and_bit_controls(tmp_path):
    for engine in base.PORTS:
        for size in base.MODELS:
            (tmp_path / f"{size}-{engine}.json").write_text(json.dumps(answers(engine, size)))
    rows = score.collect(tmp_path)
    assert rows == synthetic()
    info = score.report(rows)
    pooled = info["pooled"]
    assert pooled["both"] == pooled["sets"] == 192
    assert pooled["flags"]["both_repeats"] == pooled["count"]["both_repeats"] == 96
    assert pooled["flags"]["all_four_exact"] == 192
    assert pooled["flags"]["exact_flags"] == 768
    assert not info["retest"]
    csv_file = io.StringIO()
    score.export(rows, csv_file)
    csv_file.seek(0)
    lines = list(csv.DictReader(csv_file))
    assert len(lines) == 1536
    for item, r in zip(lines, rows, strict=True):
        assert item["selected"] == item["expected"] == r.case.target
        assert tuple(item[k] for k in panel.KEYS) == r.case.labels
        assert all(k is not None for k in item)
        if item["method"] == "flags":
            assert "".join(item["mark_" + k] for k in panel.KEYS) == panel.expected(r.case)
            assert item["all_marks_match"] == "1"
        else:
            assert item["mark_R1"] == item["all_marks_match"] == ""


def test_total_can_be_misleading_when_answers_are_constant():
    both = score.report(synthetic("both"))["pooled"]
    assert both["neither"] == both["sets"] == 192
    assert both["flags"]["withheld"] == both["count"]["withheld"] == 576
    assert both["flags"]["missed"] == 192
    assert both["flags"]["none_marked"] == 768
    assert both["flags"]["exact_flags"] == 192
    assert both["flags"]["coincidental_stop"] == 384
    assert both["flags"]["all_four_exact"] == 0
    assert not score.report(synthetic("flags"))["retest"]
    improved = score.report(synthetic("count"))
    assert improved["pooled"]["flags_only"] == 192 and improved["retest"]


def test_missed_and_incorrect_selection_do_not_hide_one_failed_model():
    rows = synthetic("count")
    # One invalid flag is a regression in the otherwise strong condition.
    i = next(i for i, r in enumerate(rows) if r.rule == "flags" and r.case.kind == "missing")
    rows[i] = replace(rows[i], reply=None)
    result = score.report(rows)
    assert not result["retest"]
    assert result["pooled"]["flags"]["ambiguous_invalid"] == 1
    assert result["pooled"]["flags"]["both_repeats"] == 95
    assert result["pooled"]["flags_only"] == 191
    assert not result["nondecreasing"][rows[i].model]
    rows[i] = replace(rows[i], reply="0100")
    result = score.report(rows)
    assert result["pooled"]["flags"]["guessed"] == 1
    assert not result["retest"]
    j = next(j for j, r in enumerate(rows) if r.rule == "flags" and r.case.target == "R1")
    for value, label in [(None, "unique_invalid"), ("0100", "wrong"), ("0000", "missed")]:
        rows[j] = replace(rows[j], reply=value)
        assert score.report(rows)["pooled"]["flags"][label] == 1


@pytest.mark.parametrize(
    "patch",
    [
        {"case": 2},
        {"round": True},
        {"input": 2.2},
        {"output": 129},
        {"ms": 45001},
        {"reply": 1},
        {"reply": "R0"},
        {"reply": "10001"},
        {"reply": " 0010"},
        {"prompt": "private"},
    ],
)
def test_incorrect_or_unapproved_fields_are_never_exported(patch):
    data = answers()
    data["records"][0].update(patch)
    with pytest.raises(ValueError):
        score.validate(data, "llamacpp", "06")


def test_pairing_requires_both_repeats_and_all_models():
    rows = synthetic()
    with pytest.raises(ValueError, match="duplicate"):
        score.paired(rows + [rows[0]])
    with pytest.raises(ValueError, match="missing"):
        score.paired(rows[1:])
    with pytest.raises(ValueError, match="four model"):
        score.report(rows[:384])
    data = answers()
    data["controls"]["sets"] = 24.0
    with pytest.raises(ValueError, match="controls"):
        score.validate(data, "llamacpp", "06")
