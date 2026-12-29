"""The synthetic panel may change the one hint, never the answer or verifier."""

from collections import Counter

import pytest

from services.research import model_protocol as protocol
from tests.performance import model_family as family
from tests.performance import model_review


def test_schedule_balanced_positions_temporal_and_amount_decoys():
    assert len(family.CASES) == len(set(family.CASES)) == 24
    assert len({(a, b) for _, a, b in family.CASES}) == 16
    assert family.CASES != tuple(sorted(family.CASES))
    for name in range(3):
        for side in (1, 2):
            counts = Counter(case[side] for case in family.CASES if case[0] == name)
            assert counts == dict.fromkeys(range(4), 2)
    for i, (name, a, b) in enumerate(family.CASES):
        for filing, position in zip(protocol._FILINGS, (a, b), strict=True):
            cells = family.directory(filing, i)
            assert cells[position].key == "parent"
            assert cells[position].label == family.NAMES[name]
            assert len({r.label for r in cells}) == 4
            assert sum(r.value == filing.value for r in cells) == 2
            prompt = protocol._catalogue_prompt(filing, cells, aliases=True)
            assert all(r.label in prompt and str(abs(r.value)) not in prompt for r in cells)


@pytest.mark.parametrize("task", ["single", "family"])
def test_default_is_only_offline_controls(monkeypatch, task):
    def forbidden(*args, **kwargs):
        raise AssertionError("unexpected connection")

    monkeypatch.setattr(model_review, "probe_local", forbidden)
    obj = family.evaluate(task=task, run_local=False, protocol_name="ollama", model="", port=None)
    assert obj == {
        "task": task,
        "network": "off",
        "planned_pairs": 24,
        "accepted_controls": 48,
        "rejected_decoys": 144,
        "exact_label_controls": {"unique": 48, "missing": 48, "ambiguous": 48},
    }


def test_only_one_line_changes_and_failed_rows_are_not_retried(monkeypatch):
    original = protocol._ALIAS_HINT, protocol._alias_cells, model_review.formal_rows
    requests = []

    def refused(kind, model, **kwargs):
        assert kwargs["enabled"] and kwargs["mode"] == "aliases"
        requests.append(
            [
                protocol._catalogue_prompt(f, protocol._alias_cells(f), aliases=True)
                for f in protocol._FILINGS
            ]
        )
        raise protocol.ProbeError("citation")

    monkeypatch.setattr(model_review, "probe_local", refused)
    for task in ("single", "family"):
        result = family.evaluate(
            task=task, run_local=True, protocol_name="llamacpp", model="stock-local", port=18161
        )
        assert result["failures"] == {"citation": 24}
        assert result["attempted_pairs"] == 24 and result["verified_pairs"] == 0
        assert (protocol._ALIAS_HINT, protocol._alias_cells, model_review.formal_rows) == original
    assert len(requests) == 48
    for one, many in zip(requests[:24], requests[24:], strict=True):
        for x, y in zip(one, many, strict=True):
            assert x.count(original[0]) == 1
            assert x.replace(original[0], family.HINT) == y
