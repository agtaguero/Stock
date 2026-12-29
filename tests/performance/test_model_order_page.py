import base64
import hashlib
import json
from pathlib import Path

import pytest

from .model_order import CASES, NAMES
from .model_order_page import render
from .model_order_report import ENGINES, QUARTETS
from .offline_page import with_data
from .test_model_order_report import trial


def fixtures(folder: Path) -> None:
    for (size, engine), order in zip(ENGINES, QUARTETS, strict=True):
        for number, task in enumerate(order + order[::-1], 1):
            data = trial(size, engine, task)
            data["rows"][7]["note"] = "</script><script>PRIVATE_NOTE</script>"
            (folder / f"{size}-{engine}-{number}.json").write_text(json.dumps(data))


def test_closed_offline_guide_contains_all_and_only_review_material(tmp_path):
    fixtures(tmp_path)
    page = render(tmp_path)
    assert "PRIVATE" not in page and str(tmp_path) not in page
    assert all(clause in page for clause in ("default-src 'none'", "connect-src 'none'"))
    assert page.count("<script") == page.count("</script>") == 1
    script = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode("ascii")
    assert f"script-src 'sha256-{digest}'" in page
    data, _ = json.JSONDecoder().raw_decode(script.split("const source = ")[1])
    assert len(data["catalogues"]) == 48 and len(data["rows"]) == 1536
    assert data["tasks"] == list(QUARTETS[0])
    for (title, a, b), (first, second) in zip(CASES, data["catalogues"], strict=True):
        assert first[a] == second[b] == NAMES[title]
    for i, row in enumerate(data["rows"]):
        title, a, b = CASES[int(row[4]) - 1]
        assert row[5:8] == [NAMES[title], f"R{a + 1}", f"R{b + 1}"]
        assert row[8] == ("单一全称" if i % 4 in (0, 2) else "三种名称")
        assert row[9] == ("名称" if i % 4 < 2 else "行号")
        assert row[10:] == ["通过", "100"]


def test_missing_or_reused_trial_is_not_a_repeat(tmp_path):
    fixtures(tmp_path)
    last = tmp_path / "17-ollama-8.json"
    last.unlink()
    with pytest.raises(FileNotFoundError):
        render(tmp_path)
    last.hardlink_to(tmp_path / "17-ollama-1.json")
    with pytest.raises(ValueError, match="used twice"):
        render(tmp_path)


def test_page_obeys_ledger_validation(tmp_path):
    fixtures(tmp_path)
    path = tmp_path / "06-llamacpp-1.json"
    data = json.loads(path.read_text())
    data["rows"][5]["expected_rows"] = ["R1", "R1", "R2"]
    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="行号"):
        render(tmp_path)


@pytest.mark.parametrize(
    ("template", "data"),
    [
        ("__SCRIPT_HASH__<script>__DATA__</script>", ["</script>"]),
        ("__SCRIPT_HASH__<script>__DATA__</script>", ["__SCRIPT_HASH__"]),
        ("__SCRIPT_HASH__<script>__DATA__</script>", [float("nan")]),
        ("__SCRIPT_HASH__<script>__DATA__</script><script>0</script>", []),
        ("__SCRIPT_HASH____DATA__<script>0</script>", []),
        ("__SCRIPT_HASH__<script>1</script>", []),
    ],
)
def test_rejects_ambiguous_template_or_data(tmp_path, template, data):
    page = tmp_path / "page.html"
    page.write_text(template)
    with pytest.raises(ValueError):
        with_data(page, "__DATA__", data)
