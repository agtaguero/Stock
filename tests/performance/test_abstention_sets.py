"""Paired controls use only fictional answers. No runtime or network is needed."""

import base64
import hashlib
import json

import pytest

from . import abstention_sets as matched
from . import model_abstention as panel
from .test_model_abstention_report import data


def fixture(folder, rule="example"):
    for size in panel.MODELS:
        for engine in panel.PORTS:
            raw = data(size, engine)
            for item in raw["records"]:
                if rule == "zero":
                    item["reply"] = "R0"
                if rule == "oracle":
                    item["reply"] = panel.CASES[item["case"] - 1].target
            (folder / f"{size}-{engine}.json").write_text(json.dumps(raw))


def test_four_correct_answers_must_use_the_same_model_and_round(tmp_path):
    fixture(tmp_path)
    report = matched.build(tmp_path)
    groups = report["groups"]
    assert sorted(n for g in groups for n in g) == list(range(1, 97))
    assert all(len(g) == 4 for g in groups)
    for g in groups:
        questions = [panel.CASES[i - 1] for i in g]
        assert tuple(q.kind for q in questions) == panel.KINDS
        assert len({(q.side, q.title, q.first, q.second) for q in questions}) == 1
    assert len(report["records"]) == 384
    brief = report["scores"]["all"]["brief"]
    assert brief["sets"] == 192 and brief["all_four"] == brief["twice"] == 0
    assert brief["picked_without_target"] == 192
    assert brief["correct"] == 576
    count = report["scores"]["all"]["count"]
    assert count["has_invalid"] == count["all_four"] == count["changed"] == 96
    assert count["pairs"] == 96 and count["twice"] == 0
    for k in report["models"]:
        assert report["scores"][k]["count"]["all_four"] == 24


@pytest.mark.parametrize("strategy", ["zero", "oracle"])
def test_refusing_all_questions_scores_three_quarters_but_no_complete_set(strategy, tmp_path):
    fixture(tmp_path, strategy)
    overall = matched.build(tmp_path)["scores"]["all"]
    for scores in overall.values():
        assert scores["correct"] == (576 if strategy == "zero" else 768)
        assert scores["all_four"] == (0 if strategy == "zero" else 192)
        assert scores["twice"] == (0 if strategy == "zero" else 96)
        assert scores["all_zero"] == (192 if strategy == "zero" else 0)
        assert scores["changed"] == scores["has_invalid"] == 0


def test_report_has_one_local_script_and_matches_original_results(tmp_path):
    fixture(tmp_path)
    page, results = matched.document(tmp_path)
    code = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in page
    content = json.loads(code.split("const data = ")[1].split("\n")[0])
    assert content["scores"] == results
    assert len(content["records"]) == 384
    assert "connect-src 'none'" in page
    for marker in (
        "__DATA__",
        "__HASH__",
        "fetch(",
        "XMLHttpRequest",
        ".innerHTML",
        "localStorage",
        "WebSocket(",
    ):
        assert marker not in page
    (tmp_path / "06-ollama.json").write_text("{}")
    with pytest.raises(ValueError):
        matched.document(tmp_path)
