"""No inference. Every combination remains inspectable, including invalid receipts."""

import csv
import io
from pathlib import Path

import pytest

from . import model_agreement as m
from . import model_pairs
from .test_model_pairs import create


@pytest.mark.parametrize(
    ("target", "left", "right", "expected"),
    [
        ("R1", "R1", "R1", "hit"),
        ("R2", "R1", "R1", "wrong"),
        ("R0", "R1", "R1", "guess"),
        ("R0", "R0", "R0", "stop"),
        ("R2", "R0", "R0", "miss"),
        ("R2", "R1", "R2", "different"),
        ("R0", "R1", "R2", "different_all_wrong"),
        ("R0", None, "R0", "invalid"),
        ("R0", None, None, "invalid"),
    ],
)
def test_same_action_is_not_necessarily_correct(target, left, right, expected):
    for n in (1, 2, 4):
        assert m.grade(target, (left, right) * n) == m.grade(target, (right, left) * n) == expected


def test_bad_size_or_unknown_choice():
    for target, options in [
        ("R2", ()),
        ("R1", ("R0",)),
        ("R5", ("R4", "R4")),
        ("R1", ("R1", "R1", "R0")),
        ("R1", ("", "R0")),
    ]:
        with pytest.raises(ValueError):
            m.grade(target, options)


def test_all_repeats_must_select_the_same_row():
    q = m.Question("abstention-brief", 4, ("R4",) * 4 + ("R1",) * 4)
    assert q.case.target == "R0"
    scores = q.outcomes()
    assert scores["four"] == ("guess", "guess")
    assert scores["eight"] == ("different_all_wrong",)


def test_realign_raw_with_crossed_execution_order(tmp_path):
    create(tmp_path)
    panels = model_pairs.collect(tmp_path)
    entry = panels["abstention-brief"][3]
    # 0.6B and 1.7B agree on llama.cpp, disagree on Ollama.
    entry[-1] = [[5, row] for row in ("R4", "R1", "R4", "R0")]
    rows = m.align(panels)
    assert len(rows) == 384
    assert rows[3].replies[:4] == ("R4", "R4", "R1", "R0")
    for panel in panels.values():
        panel.reverse()
    assert rows == m.align(panels)
    assert rows[3].outcomes()["llamacpp"][0] == "guess"
    assert rows[3].outcomes()["ollama"][0] == "different"
    summary = m.counts(rows)
    for scopes in summary.values():
        assert tuple(sum(c.values()) for c in scopes.values()) == (192, 192, 192, 96)
    assert summary["abstention-count"]["eight"]["invalid"] == 24
    assert summary["flags-flags"]["four"]["hit"] == 48
    assert summary["flags-flags"]["four"]["stop"] == 144
    buffer = io.StringIO()
    m.export(rows, buffer)
    records = list(csv.DictReader(io.StringIO(buffer.getvalue())))
    assert len(records) == 384
    assert all(None not in row and all(row.values()) for row in records)
    assert records[3]["17-llamacpp_run1"] == "R4"
    assert records[3]["17-ollama_run1"] == "R0"
    assert records[3]["llamacpp_run1"] == "guess"
    assert sum(r["eight"] == "invalid" for r in records) == 24


@pytest.mark.parametrize(
    "fault", ["bank", "duplicate", "truth", "repeat", "number", "kind", "omitted", "size", "local"]
)
def test_invalid_alignment_fails_closed(tmp_path, fault, monkeypatch):
    create(tmp_path)
    panels = model_pairs.collect(tmp_path)
    series = panels["flags-count"]
    if fault == "bank":
        panels.pop("flags-flags")
    elif fault == "duplicate":
        series[0] = series[1]
    elif fault == "truth":
        series[0][3] = "invalid"
    elif fault == "repeat":
        series[0][1] = True
    elif fault == "number":
        series[0][0] = 0
    elif fault == "kind":
        series[0][2] = "other"
    elif fault == "omitted":
        series.pop()
    elif fault == "size":
        series[0][-1].pop()
    else:
        monkeypatch.setattr(m.first.Case, "local", lambda self: "R2")
    with pytest.raises(ValueError):
        m.align(panels)


def test_published_choices_match_both_exports():
    """A second path checks all 3,072 replies by label and source, even without the ZIP."""
    folder = Path(__file__).resolve().parents[2] / "docs/evidence/p17"

    def read(name):
        with (folder / (name + ".csv")).open(encoding="utf-8-sig", newline="") as f:
            return list(csv.DictReader(f))

    lookup = {}
    for bank in ("abstention", "flags"):
        for row in read(bank):
            if bank == "abstention":
                model = {"Qwen3-0.6B": "06", "Qwen3-1.7B": "17"}[row["模型"]] + "-" + row["服务"]
                rule, run, number = row["提示"], row["重复"], int(row["题号"])
                source, kind, target, choice = (
                    row["来源"],
                    row["题型"],
                    row["标准行号"],
                    row["模型行号"],
                )
            else:
                model, rule, run, number = (
                    row["model"],
                    row["method"],
                    row["repeat"],
                    int(row["case"]),
                )
                source, kind, target, choice = (
                    row["source"],
                    row["kind"],
                    row["expected"],
                    row["selected"],
                )
                if rule == "flags":
                    marks = [row[f"mark_R{i}"] for i in range(1, 5)]
                    assert all(v in {"0", "1"} for v in marks)
                    assert choice == (f"R{marks.index('1') + 1}" if marks.count("1") == 1 else "R0")
            panel = f"{bank}-{rule}"
            case = m.BANKS[panel][number - 1]
            assert (case.source, case.kind, case.target, case.local()) == (
                source,
                kind,
                target,
                target,
            )
            assert case.labels == tuple(row[f"R{i}"] for i in range(1, 5))
            key = panel, number, run, model
            assert key not in lookup
            lookup[key] = choice or None

    assert len(lookup) == 3072
    rows = [
        m.Question(
            bank,
            i,
            tuple(lookup.pop((bank, i, run, model)) for run in ("1", "2") for model in m.MODELS),
        )
        for bank, cases in m.BANKS.items()
        for i in range(1, len(cases) + 1)
    ]
    assert not lookup
    buf = io.StringIO()
    m.export(rows, buf)
    assert buf.getvalue().encode("utf-8-sig") == (folder / "agreement.csv").read_bytes()
    results = m.counts(rows)
    brief = results["abstention-brief"]
    assert [brief["eight"][k] for k in ("hit", "guess")] == [14, 14]
    assert sum(brief[k]["guess"] for k in m.first.PORTS) == 74
    flags = results["flags-flags"]["eight"]
    assert [flags[k] for k in ("hit", "stop", "miss")] == [1, 56, 2]
