import json

import pytest

from tests.performance import model_holdout, model_sweep


def test_holdout_is_frozen_and_disjoint_from_desktop_and_first_sweep():
    cases = model_holdout.amounts(32)
    assert model_holdout.HOLDOUT_SEED != model_sweep.SEED
    assert cases[:12] == model_holdout.amounts(12)
    values = {v for pair in cases for v in pair}
    assert len(values) == 64
    assert values.isdisjoint((123400, 105600))
    assert values.isdisjoint(v for pair in model_sweep.amounts(32) for v in pair)
    for index in range(0, 32, 4):
        zeros, loss, signed, large = cases[index : index + 4]
        assert all("0000" in str(value) for value in zeros)
        assert abs(loss[1] - loss[0]) == 1 and max(loss) <= -(10**10) + 1
        assert signed[0] == -signed[1]
        assert min(large) >= 10**9
    for bad in (-1, 0, True, 1.0, 33):
        with pytest.raises(ValueError):
            model_holdout.amounts(bad)


def test_holdout_does_not_modify_the_first_sweep_or_open_a_connection(monkeypatch, capsys):
    def fail(*args, **kwargs):
        pytest.fail("offline holdout cannot connect to any model")

    original = model_sweep.amounts
    monkeypatch.setattr(model_sweep, "probe_local", fail)
    monkeypatch.setattr("sys.argv", ["model_holdout", "--rounds", "32"])
    assert model_holdout.main() == 0
    report = json.loads(capsys.readouterr().out)
    assert report["network"] == "off" and report["seed"] == model_holdout.HOLDOUT_SEED
    assert report["accepted_controls"] == report["rejected_constant_answers"] == 64
    assert model_sweep.SEED == 20261229 and model_sweep.amounts is original
