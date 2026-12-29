"""Verify factorial inputs, no-surprise networking, and no answer leakage."""

import json
from dataclasses import replace
from itertools import product

import pytest

from services.research import model_protocol as protocol
from tests.performance import model_order as order
from tests.performance import model_review
from tests.performance.model_family import HINT, NAMES


def test_each_label_gets_identical_source_and_revision_positions():
    assert len(order.CASES) == len(set(order.CASES)) == 48
    assert set(order.CASES) == set(product(range(3), range(4), range(4)))
    for sequence in (*order.QUARTETS, *zip(*order.QUARTETS, strict=True)):
        assert set(sequence) == set(order.QUARTETS[0])
    for a, b in product(range(4), repeat=2):
        for version, row in zip(protocol._FILINGS, (a, b), strict=True):
            cases = [order.directory(version, order.CASES.index((n, a, b))) for n in range(3)]
            assert [v[row].label for v in cases] == list(NAMES)
            assert len({v[:row] + v[row + 1 :] for v in cases}) == 1
            assert all(v[row].key == "parent" and v[row].value == version.value for v in cases)
            assert all(sum(c.value == version.value for c in v) == 2 for v in cases)


def test_order_alone_changes_only_map_direction():
    for f in protocol._FILINGS:
        for i in range(48):
            cells = order.directory(f, i)
            left = protocol._catalogue_prompt(f, cells, aliases=True)
            right = order.row_first(f, cells, aliases=True)
            x, a = left.rsplit("\n", 1)
            y, b = right.rsplit("\n", 1)
            assert x == y
            assert list(json.loads(b).items()) == [(v, k) for k, v in json.loads(a).items()]
            assert all(str(c.value) not in left + right for c in cells)
            duplicated = (replace(cells[0], label=cells[1].label), *cells[1:])
            with pytest.raises(ValueError):
                order.row_first(f, duplicated, aliases=True)


@pytest.mark.parametrize("task", order.QUARTETS[0])
def test_offline_stays_off_and_all_controls_match(task, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("offline run reached transport")

    monkeypatch.setattr(model_review, "probe_local", forbidden)
    result = order.evaluate(
        task=task, run_local=False, protocol_name="llamacpp", model="", port=None
    )
    assert result == dict(
        network="off",
        task=task,
        planned_pairs=48,
        accepted_controls=96,
        rejected_decoys=288,
        exact_label_controls=dict(unique=96, missing=96, ambiguous=96),
    )


@pytest.mark.parametrize("task", order.QUARTETS[0])
def test_each_condition_uses_the_specified_hint_and_layout_no_retries(monkeypatch, task):
    original = (
        protocol._ALIAS_HINT,
        protocol._catalogue_prompt,
        protocol._alias_cells,
        model_review.formal_rows,
        model_review.ORDERS,
    )
    calls = []

    def reject(kind, model, **kwargs):
        assert kwargs["enabled"] and kwargs["mode"] == "aliases"
        for f in protocol._FILINGS:
            prompt = protocol._catalogue_prompt(f, protocol._alias_cells(f), aliases=True)
            assert (HINT in prompt) == task.startswith("three")
            assert (original[0] in prompt) == task.startswith("one")
            lookup = json.loads(prompt.rsplit("\n", 1)[1])
            assert ("R1" in lookup) == task.endswith("row")
        calls.append(True)
        raise protocol.ProbeError("citation")

    monkeypatch.setattr(model_review, "probe_local", reject)
    result = order.evaluate(
        task=task, run_local=True, protocol_name="llamacpp", model="local-test", port=18090
    )
    assert len(calls) == result["attempted_pairs"] == 48
    assert result["failures"] == {"citation": 48}
    assert (
        protocol._ALIAS_HINT,
        protocol._catalogue_prompt,
        protocol._alias_cells,
        model_review.formal_rows,
        model_review.ORDERS,
    ) == original
