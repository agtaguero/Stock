"""Only synthetic controls. Never require installed weights or a model process."""

import json
from pathlib import Path

import pytest

from tests.performance import probe_report as viewer


def measurement(task="formal", size="06", engine="llamacpp"):
    cases = viewer.sources(task)
    n = len(cases)
    money = task in viewer.NUMBERS
    alias = "stock-local" if size == "06" else "stock-17"
    entries = []
    failure = "mismatch" if money else "citation"
    for i, case in enumerate(cases):
        row = {"pair": i + 1, "elapsed_ms": 1200 + i, "status": "ok" if i else failure}
        if money:
            row["expected_fen"] = list(map(int, case["values"]))
        else:
            row["expected_rows"] = case["expected"]
        entries.append(row)
    result = {
        "model": alias + (":latest" if engine == "ollama" else ""),
        "protocol": engine,
        "task": task,
        "network": "loopback",
        "planned_pairs": n,
        "attempted_pairs": n,
        "verified_pairs": n - 1,
        "failures": {failure: 1},
        "accepted_controls": 2 * n,
        "rows": entries,
        "extra": "DO_NOT_INCLUDE</script>",
    }
    if money:
        result.update(seed=viewer.NUMBERS[task][0], rejected_constant_answers=2 * n)
    else:
        result["rejected_decoys"] = 6 * n
    if task in viewer.FAMILY_ROUNDS:
        result["exact_label_controls"] = {"unique": 48, "missing": 48, "ambiguous": 48}
        for row in entries:
            row["target"] = "DO_NOT_INCLUDE</script>"
    return result


def test_all_panels_are_derived_from_known_cases_and_no_raw_text_is_copied(tmp_path: Path):
    for size, engine in viewer.ENGINES:
        folder = tmp_path / "models" / size
        folder.mkdir(exist_ok=True, parents=True)
        for label in (*viewer.NUMBERS, "locate", "distractors"):
            (folder / f"final-{engine}-{label}.json").write_text(
                json.dumps(measurement(label, size, engine))
            )
        paired = tmp_path / "wording"
        paired.mkdir(exist_ok=True)
        for n, label in enumerate(viewer.ORDERS, 1):
            (paired / f"{size}-{engine}-{n}.json").write_text(
                json.dumps(measurement(label, size, engine))
            )
    with pytest.raises(ValueError):
        viewer.collect(tmp_path, aliases=True)
    extra = tmp_path / "aliases"
    extra.mkdir()
    for size, engine in viewer.ENGINES:
        for n, label in enumerate(viewer.HINT_ROUNDS, 1):
            (extra / f"{size}-{engine}-{n}.json").write_text(
                json.dumps(measurement(label, size, engine))
            )
    combined = viewer.collect(tmp_path, aliases=True)
    assert len(combined) == 13
    assert combined[9:] == [combined[6]] * 4
    assert sum(len(s) for r in combined for s in r["series"]) == 576 + 384 + 384
    assert "DO_NOT_INCLUDE" not in viewer.render(tmp_path, aliases=True)
    with pytest.raises(ValueError):
        viewer.collect(tmp_path, families=True)
    heldout = tmp_path / "families"
    heldout.mkdir()
    for size, engine in viewer.ENGINES:
        for n, label in enumerate(viewer.FAMILY_ROUNDS, 1):
            (heldout / f"{size}-{engine}-{n}.json").write_text(
                json.dumps(measurement(label, size, engine))
            )
    all_panels = viewer.collect(tmp_path, families=True)
    assert len(all_panels) == 17 and all_panels[:13] == combined
    assert all_panels[13:] == [all_panels[13]] * 4
    assert all_panels[13]["cases"] != combined[12]["cases"]
    assert sum(len(s) for r in all_panels for s in r["series"]) == 576 + 3 * 384
    for c in all_panels[13]["cases"]:
        for titles, expected in zip(c["titles"], c["expected"], strict=True):
            assert c["target"] == titles[int(expected[1]) - 1]
    html = viewer.render(tmp_path, families=True)
    assert "DO_NOT_INCLUDE" not in html and html.count("</script>") == 1
    assert html == viewer.render(tmp_path, aliases=True, families=True)
    assert "本期归属于母公司所有者的净利润" in html
    bad_family = heldout / "06-llamacpp-2.json"
    bad_family.write_text(json.dumps(measurement("single")))
    with pytest.raises(ValueError):
        viewer.collect(tmp_path, families=True)
    assert viewer.collect(tmp_path, aliases=True) == combined
    bad = extra / "06-llamacpp-2.json"
    bad.write_text(json.dumps(measurement("formal")))
    with pytest.raises(ValueError):
        viewer.render(tmp_path, aliases=True)
    panels = viewer.collect(tmp_path)
    assert [len(p["cases"]) for p in panels] == [32] * 3 + [24] * 6
    assert sum(len(s) for panel in panels for s in panel["series"]) == 576 + 384
    assert panels[4] == panels[5] == panels[8]
    assert panels[6] == panels[7]
    assert panels[4]["cases"][6]["expected"] == panels[6]["cases"][6]["expected"] == ["R2", "R3"]
    assert panels[4]["cases"][6]["titles"] != panels[6]["cases"][6]["titles"]
    html = viewer.render(tmp_path)
    assert "__MEASURED_CASES__" not in html and "DO_NOT_INCLUDE" not in html
    assert "default-src 'none'" in html
    assert html.count("</script>") == 1
    assert "本期归属于母公司股东的净利润" in html
    assert "http:" not in html and "https:" not in html


@pytest.mark.parametrize(
    "bad",
    [
        "source",
        "time",
        "order",
        "missing",
        "task",
        "status",
        "model",
        "total",
        "error",
        "candidate",
    ],
)
def test_incomplete_or_inconsistent_models_are_rejected(bad):
    d = measurement()
    if bad == "source":
        d["network"] = "off"
    elif bad == "time":
        d["rows"][0]["elapsed_ms"] = -1
    elif bad == "order":
        d["rows"][1]["pair"] = 1
    elif bad == "missing":
        d["rows"].pop()
    elif bad == "task":
        d["task"] = "distractors"
    elif bad == "status":
        d["rows"][0]["status"] = "timeout"
    elif bad == "model":
        d["model"] = "unknown"
    elif bad == "total":
        d["verified_pairs"] += 1
    elif bad == "error":
        d["failures"] = {}
    else:
        d["rows"][0]["expected_rows"] = ["R0", "R0"]
    with pytest.raises(ValueError):
        viewer.checked(d, "formal", "06", "llamacpp", viewer.sources("formal"))


@pytest.mark.parametrize(
    "controls",
    [
        None,
        {"unique": 48, "missing": 48},
        {"unique": 48, "missing": 48, "ambiguous": 47},
        {"unique": 48, "missing": 48.0, "ambiguous": 48},
    ],
)
def test_held_out_cases_require_exact_match_checks(controls):
    d = measurement("family")
    d["exact_label_controls"] = controls
    with pytest.raises(ValueError, match="逐字匹配"):
        viewer.checked(d, "family", "06", "llamacpp", viewer.sources("family"))


@pytest.mark.parametrize("bad", ["seed", "value", "typing"])
def test_reject_a_substituted_numeric_fixture(bad):
    d = measurement("extract")
    if bad == "seed":
        d["seed"] += 1
    elif bad == "value":
        d["rows"][0]["expected_fen"][0] += 1
    else:
        d["rows"][0]["expected_fen"][0] = str(d["rows"][0]["expected_fen"][0])
    with pytest.raises(ValueError):
        viewer.checked(d, "extract", "06", "llamacpp", viewer.sources("extract"))


def test_row_questions_distinguish_bad_receipts_from_wrong_rows():
    d = measurement("family")
    d["rows"][1]["status"] = "mismatch"
    d["failures"]["mismatch"] = 1
    d["verified_pairs"] -= 1
    results = viewer.checked(d, "family", "06", "llamacpp", viewer.sources("family"))
    assert results[:3] == [[False, 1200, False], [False, 1201, True], [True, 1202, False]]
    d["failures"]["mismatch"] = True
    with pytest.raises(ValueError, match="计数"):
        viewer.checked(d, "family", "06", "llamacpp", viewer.sources("family"))
