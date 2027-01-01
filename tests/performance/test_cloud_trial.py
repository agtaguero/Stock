"""Cross-implementation inputs must stay fictional and deterministic."""

from tests.performance.cloud_trial import CASES, ROOT, expected, files, fixture, table


def test_frozen_trial_values_and_oracle():
    for name, data in files().items():
        assert (ROOT / name).read_bytes() == data.encode()
    assert sum(len(fixture(case)) for case in CASES) == 125
    for case in CASES:
        assert all(len(line.split(",")) == 29 for line in table(fixture(case)).splitlines())


def test_first_shortage_is_not_erased_by_a_later_recovery():
    sample = fixture("desk")
    assert expected(sample[:6])["result"] == "incomplete"
    assert expected(sample[:7])["result"] == "review"
    assert expected(sample[:8])["result"] == "review"
    assert expected(sample[:9])["result"] == "stop"
    assert expected(sample)["stopDays"] == 1
    assert expected(sample)["result"] == "stop"
    assert expected(fixture("closed"))["result"] == "review"
    assert expected(fixture("server"))["result"] == "stop"


def test_pending_costs_and_competing_roles():
    pending = expected(fixture("pending"))
    assert pending["unknownFees"] == 1
    assert pending["knownFen"] == 2
    assert pending["failed"] == pending["pending"] == pending["timeouts"] == 1
    assert pending["bDone"] == 16
    assert pending["dirDone"] == 11
    assert expected(fixture("unverified"))["resets"] == 0
    assert expected(fixture("gap"))["resets"] == 0
    assert expected(fixture("gap"))["gaps"] == 1
    assert {case: expected(fixture(case))["knownFen"] for case in CASES[-3:]} == {
        "openai": 17,
        "deepseek": 23,
        "qwen": 29,
    }
