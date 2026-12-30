"""AI13 is a replay of preassigned questions. No server, provider or clock is needed."""

import base64
import csv
import hashlib
import io
import json
from dataclasses import replace

import pytest

from . import model_pairs as p
from .test_model_abstention_report import data
from .test_model_flags_report import answers


def test_twenty_assigned_seventeen_common():
    result = p.score(p.example(), 1000)
    a, b = result["a"], result["b"]
    assert result["assigned"] == 20 and result["common"] == 17
    assert (a["on_time"], a["delivery_pct"], a["paired_correct"], a["accuracy_pct"]) == (
        18,
        "90.00",
        16,
        "94.12",
    )
    assert (b["on_time"], b["delivery_pct"], b["paired_correct"], b["accuracy_pct"]) == (
        19,
        "95.00",
        15,
        "88.24",
    )
    assert a["timely_correct"] == b["timely_correct"] == 17
    assert p.score(list(reversed(p.example())), 1000) == result


def test_zero_overlap_differs_from_zero_correct():
    a, b = p.Answer(1000, True), p.Answer(1001, False)
    both = [p.Assignment(1, 1, a, b), p.Assignment(1, 2, b, a)]
    none = p.score(both, 1000)
    assert none["common"] == 0 and none["a"]["on_time"] == none["b"]["on_time"] == 1
    assert none["a"]["accuracy_pct"] is none["b"]["accuracy_pct"] is None
    assert p.score(both, None)["a"]["accuracy_pct"] == "50.00"
    wrong = p.score([p.Assignment(1, 1, b, b)], 1001)
    assert wrong["a"]["accuracy_pct"] == "0.00" and wrong["neither"] == 1
    assert p.percent(1, 32) == "3.13"


def test_invalid_does_not_become_correct_refusal_or_get_charged_twice():
    valid = p.Answer(10, True)
    rows = [
        p.Assignment(1, 1, p.Answer(120, None), valid),
        p.Assignment(1, 2, p.Answer(None, None), p.Answer(11, False)),
        p.Assignment(2, 1, valid, valid),
        p.Assignment(2, 2, p.Answer(11, True), valid),
    ]
    info = p.score(rows, 10)
    assert info["a"] == dict(
        on_time=1,
        late=1,
        missing=1,
        invalid=1,
        timely_correct=1,
        paired_correct=1,
        delivery_pct="25.00",
        accuracy_pct="100.00",
    )
    assert info["common"] == info["both"] == 1 and info["b"]["delivery_pct"] == "75.00"
    assert p.score(rows, None)["common"] == 2


@pytest.mark.parametrize("bad", [-1, 0.0, False, "1"])
def test_reject_accidental_elapsed_conversions(bad):
    with pytest.raises(ValueError):
        p.score(p.example(), bad)
    with pytest.raises(ValueError):
        p.Answer(bad, True)


def test_invalid_inputs_and_duplicates():
    with pytest.raises(ValueError):
        p.Answer(None, False)
    with pytest.raises(ValueError):
        p.Answer(1, 1)
    with pytest.raises(ValueError):
        p.score([], 1)
    rows = p.example()
    with pytest.raises(ValueError):
        p.score(rows + [rows[0]], None)
    with pytest.raises(ValueError):
        p.score([replace(rows[0], repeat=False)], None)
    for left, right in [(0, 0), (0, 3), (1, 2)]:
        with pytest.raises(ValueError):
            p.assignments([], left, right)


def create(root):
    for name in ("abstention", "flags"):
        folder = root / name
        folder.mkdir()
        for model in p.MODELS:
            size, engine = model.split("-")
            body = data(size, engine) if name == "abstention" else answers(engine, size)
            (folder / (model + ".json")).write_text(json.dumps(body))


def test_only_identical_question_rule_and_repeat_are_paired(tmp_path):
    create(tmp_path)
    panels = p.collect(tmp_path)
    assert set(panels) == {"abstention-brief", "abstention-count", "flags-count", "flags-flags"}
    for rows in panels.values():
        assert len(rows) == 192 and len({(q, t) for q, t, *_ in rows}) == 192
    grouped = p.assignments(panels["abstention-count"], 0, 2)
    # The first execution of this rule uses a different round across combinations.
    assert p.score(grouped, None)["common"] == 168
    assert p.score(grouped[:96], None)["common"] == 72
    assert p.score(grouped[96:], None)["common"] == 96
    assert p.score(p.assignments(panels["flags-count"], 0, 2), None)["common"] == 192
    csv_text = io.StringIO()
    p.export(panels, csv_text)
    lines = list(csv.DictReader(io.StringIO(csv_text.getvalue())))
    assert (
        len(lines)
        == len({(r["panel"], r["model_a"], r["model_b"], r["limit_ms"]) for r in lines})
        == 80
    )
    for r in lines:
        total = int(r["common"])
        assert sum(int(r[k]) for k in ("both", "only_a", "only_b", "neither")) == total
        for s in ("a_", "b_"):
            assert sum(int(r[s + k]) for k in ("on_time", "invalid", "late", "missing")) == 192
            assert bool(r[s + "accuracy_pct"]) == bool(total)
    assert all(r["common"] == "0" for r in lines if r["limit_ms"] == "0")


def test_page_binds_only_fixed_titles_and_bounded_timings(tmp_path):
    create(tmp_path)
    page = p.render(p.collect(tmp_path))
    code = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    assert page.count("<script>") == page.count("</script>") == 1
    assert f"script-src 'sha256-{digest}'" in page and "connect-src 'none'" in page
    assert str(tmp_path) not in page and "__PAIR_DATA__" not in page
    assert "fetch(" not in page and "localStorage" not in page
    assert all(marker in page for marker in ("证据不足", "按时率", "配对正确率"))


@pytest.mark.parametrize("fault", ["remove", "duplicate", "control", "timing", "text"])
def test_incomplete_archive_or_changed_input_is_never_inferred_as_nonresponse(tmp_path, fault):
    create(tmp_path)
    target = tmp_path / "flags" / "17-ollama.json"
    obj = json.loads(target.read_bytes())
    rows = obj["records"]
    if fault == "remove":
        rows.pop()
    elif fault == "duplicate":
        rows[-1] = rows[0]
    elif fault == "control":
        obj["controls"]["cases"] = True
    elif fault == "timing":
        rows[0]["ms"] = False
    else:
        rows[0]["reply"] = "untrusted free form"
    target.write_text(json.dumps(obj))
    with pytest.raises(ValueError):
        p.collect(tmp_path)
