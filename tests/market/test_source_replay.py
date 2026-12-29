from dataclasses import replace

import pytest

from services.market import source_replay
from services.market.source_replay import RECEIPTS, replay_source


def test_recovery_uses_the_source_clock_and_never_retroactively_changes_history(monkeypatch):
    states = [replay_source(index) for index in range(len(RECEIPTS))]
    assert [s["outcome"] for s in states] == [
        "ok",
        "ok",
        "out_of_order",
        "rate_limit",
        "timeout",
        "probing",
        "ok",
        "backfill",
        "missing_price",
        "unknown",
        "suspended",
        "ok",
        "probing",
        "ok",
    ]
    assert [i for i, s in enumerate(states) if s["accepted"]] == [0, 1, 6, 11, 13]
    assert not states[0]["hasName"] and states[0]["usable"]
    assert states[2]["eventAt"] == "10:00:01"
    assert states[2]["at"] == "10:00:03" and states[2]["price"] == 9.99
    assert all(s["lastPrice"] == 10.02 and s["lastAt"] == "10:00:02" for s in states[2:6])
    assert all(not s["usable"] for s in states[3:6])
    assert states[3]["active"] == "B" and states[4]["active"] is None
    assert states[6]["lastPrice"] == states[7]["lastPrice"] == 10.04
    assert states[6]["lastSource"] == states[7]["lastSource"] == "B"
    assert states[7]["price"] == 10.01 and states[7]["eventAt"] == "10:00:06"
    assert not states[9]["usable"] and not states[10]["usable"]
    assert states[12]["active"] == "B" and not states[12]["usable"]
    assert states[13]["active"] == "A" and states[13]["usable"]
    monkeypatch.setattr(
        source_replay, "RECEIPTS", (*RECEIPTS[:7], replace(RECEIPTS[7], price=3000), *RECEIPTS[8:])
    )
    for i in range(7):
        assert replay_source(i) == states[i]
    assert replay_source(7)["price"] == 30
    assert replay_source(7)["lastPrice"] == 10.04


@pytest.mark.parametrize("step", [-1, len(RECEIPTS)])
def test_does_not_wrap_invalid_positions(step):
    with pytest.raises(ValueError, match="越界"):
        replay_source(step)
