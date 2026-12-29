import json
from collections import Counter

from services.research import model_protocol as protocol
from tests.performance import model_holdout, model_review, model_sweep


def test_disjoint_numeric_sample_uses_a_third_seed_and_both_signs():
    values = model_review.amounts(32)
    assert len(values) == 32
    assert model_review.amounts(16) == values[:16]
    prior = [*model_holdout.amounts(32), *model_sweep.amounts(32), (123400, 105600)]
    assert {x for pair in values for x in pair}.isdisjoint(x for pair in prior for x in pair)
    assert all(min(group) < 0 or i % 4 == 0 for i, group in enumerate(values))
    assert all(len(str(abs(x))) <= 15 for pair in values for x in pair)


def test_lookup_all_orders_and_correct_fields_without_network(monkeypatch, capsys):
    original = protocol._cells

    def forbidden(*args, **kwargs):
        raise AssertionError("unexpected loopback connection")

    monkeypatch.setattr(model_review, "probe_local", forbidden)
    monkeypatch.setattr(model_sweep, "probe_local", forbidden)
    for mode in ["locate", "distractors", "extract"]:
        monkeypatch.setattr("sys.argv", ["model_review", "--task", mode])
        assert model_review.main() == 0
        report = json.loads(capsys.readouterr().out)
        assert report["network"] == "off"
        if mode in ("locate", "distractors"):
            assert report["accepted_controls"] == 48 and report["rejected_decoys"] == 144
        else:
            assert report["accepted_controls"] == report["rejected_constant_answers"] == 64
    assert original is protocol._cells


def test_failed_locator_never_retries_and_restores_the_catalogue(monkeypatch):
    original = protocol._cells
    ownership = []

    def rejected(*args, **kwargs):
        assert kwargs["mode"] == "locate" and kwargs["enabled"] is True
        ownership.append(tuple(x.key for x in protocol._cells(protocol._FILINGS[0])))
        raise protocol.ProbeError("citation")

    monkeypatch.setattr(model_review, "probe_local", rejected)
    result = model_review.labels_only(
        run_local=True, protocol_name="llamacpp", model="stock-local", port=None
    )
    assert len(ownership) == len(set(ownership)) == 24
    assert result["attempted_pairs"] == 24 and result["verified_pairs"] == 0
    assert result["failures"] == {"citation": 24}
    assert original is protocol._cells


def test_independent_positions_pass_only_the_intended_field_without_amounts():
    seen = set()
    coverage = set()
    for i, (a, b) in enumerate(model_review.POSITIONS):
        for filing, position in zip(protocol._FILINGS, (a, b), strict=True):
            cells = model_review.independent_rows(filing, i)
            assert len({x.label for x in cells}) == 4
            assert sum(x.value == filing.value for x in cells) == 2
            assert cells[position].key == "parent"
            assert cells[position].label == "本期归母净利润"
            prompt = protocol._catalogue_prompt(filing, cells)
            assert all(x.label in prompt for x in cells)
            assert all(str(abs(x.value)) not in prompt for x in cells)
            assert all(prompt.count(f"R{n}") == 1 for n in range(1, 5))
            assert prompt not in seen
            seen.add(prompt)
            coverage.add((filing.source, position, frozenset(x.label for x in cells)))
    assert len(coverage) == len(seen) == 48 and len(set(model_review.POSITIONS)) == 16
    for index in (0, 1):
        assert Counter(p[index] for p in model_review.POSITIONS) == {r: 6 for r in range(4)}
    assert sum(i == j for i, j in model_review.POSITIONS) == 4
