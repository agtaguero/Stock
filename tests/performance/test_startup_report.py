"""Pin the order, isolate pilot measurements and exclude unreviewed diagnostics."""

from hashlib import sha256

import pytest

from .startup_desktop import ARMS, ORDER, PINS, ROUNDS
from .startup_report import HERE, parse, report

CONTROL = "c706c217c7dd47ff00c4f4e6cb46bf2b6506262a"
OPTIONAL = "defd7be9537f3bd7d51d1ee1350b33061ae33beb"


def test_replicate_uses_identical_code_but_distinct_observations():
    file = HERE / "replicate.json"
    assert (
        sha256(file.read_bytes()).hexdigest()
        == "66f590448422c90fcc24146781ca5c1561618399feb54cc10c8745fd5e28e46a"
    )
    data = parse(file)
    previous = parse(HERE / "optional.json")
    assert data["commits"] == previous["commits"]
    assert data["samples"] != previous["samples"] and data["workers"] != previous["workers"]
    diff = report(data, OPTIONAL)["candidateMinusBefore"]["wallUs"]
    assert diff["start"]["faster"] == 19 and diff["throughPair"]["faster"] == 18
    assert diff["fixture"]["faster"] == diff["pilot_resources"]["faster"] == 20


def test_independent_workers_and_first_audit():
    file = HERE / "optional.json"
    assert (
        sha256(file.read_bytes()).hexdigest()
        == "5685883312ff2b21b5f5ceed7e431b2d5b67e86c46fb69129015bc0b27b62df4"
    )
    data = parse(file)
    summary = report(data, OPTIONAL)
    assert summary == report(data, OPTIONAL)
    wall = summary["arms"]["wallUs"]
    assert round(wall["candidate"]["throughPair"]["median"] / 1000) == 484
    assert "firstPair" not in wall["p19"]
    assert round(wall["candidate"]["fixture"]["median"] / 1000) == 88
    assert round(wall["candidate"]["pilot_resources"]["median"] / 1000) == 52
    for stage in ("start", "throughFirst", "throughPair", "fixture", "pilot_resources"):
        assert summary["candidateMinusBefore"]["wallUs"][stage]["faster"] == 20
    for stage in ("firstPilot", "firstPair"):
        assert summary["candidateMinusBefore"]["wallUs"][stage]["slower"] == 20
    data["workers"][0]["us"][0] += 2000000
    assert (
        report(data, OPTIONAL)["arms"]["wallUs"]["before"]["throughPair"]
        == wall["before"]["throughPair"]
    )


@pytest.mark.parametrize(
    "alter",
    [
        lambda d: d.pop("workers"),
        lambda d: d["workers"].pop(),
        lambda d: d["workers"].reverse(),
        lambda d: d["workers"][0].update(round=True),
        lambda d: d["workers"][3].update(us=[1, False]),
        lambda d: d["workers"][4].update(us=[1]),
        lambda d: d["workers"][0].update(result={}),
        lambda d: d["samples"][2]["us"].pop("secondPair"),
        lambda d: d["samples"][2]["us"].update(fixture=[123, 321]),
    ],
)
def test_reject_incomplete_worker_and_audit_counts(alter):
    data = parse(HERE / "optional.json")
    alter(data)
    with pytest.raises(ValueError):
        report(data, OPTIONAL)


def test_control_and_equal_order_balance():
    source = HERE / "control.json"
    assert (
        sha256(source.read_bytes()).hexdigest()
        == "a7baffd7a31ed304f761bec7bafcb3b70661d5a83f3519b5785fb6f5f956c04e"
    )
    obj = parse(source)
    assert ROUNDS == 20
    assert all(set(positions) == set(range(len(ARMS))) for positions in zip(*ORDER, strict=True))
    assert (
        len({(a, b) for order in ORDER for a, b in zip(order[:-1], order[1:], strict=True)}) == 12
    )
    result = report(obj, CONTROL)
    groups = result["arms"]["wallUs"]
    assert "throughFirst" not in groups["p18"]
    assert round(groups["p18"]["start"]["median"] / 1000) == 630
    assert round(groups["p19"]["start"]["p95"] / 1000) == 706
    assert round(groups["before"]["start"]["median"] / 1000) == 689
    assert round(groups["candidate"]["start"]["median"] / 1000) == 690
    assert result["candidateMinusBefore"]["wallUs"]["start"] == dict(
        median=-3944, faster=11, slower=9, equal=0
    )
    cpu = result["arms"]["cpuUs"]["candidate"]
    assert cpu["throughFirst"]["median"] > cpu["start"]["median"]
    # A slower second opening cannot change either readiness or the first open.
    for row in obj["samples"]:
        if row["arm"] == "candidate":
            row["us"]["secondPilot"][0] += 200000
    changed = report(obj, CONTROL)["arms"]["wallUs"]["candidate"]
    assert changed["secondPilot"]["median"] == groups["candidate"]["secondPilot"]["median"] + 200000
    assert changed["throughFirst"] == groups["candidate"]["throughFirst"]
    assert changed["start"] == groups["candidate"]["start"]


@pytest.mark.parametrize(
    "alter",
    [
        lambda d: d["commits"].update(candidate=PINS["p19"]),
        lambda d: d["samples"].pop(),
        lambda d: d["samples"].reverse(),
        lambda d: d["samples"][0].update(round=True),
        lambda d: d["samples"][2]["us"].pop("firstPilot"),
        lambda d: d["samples"][0]["us"].update(unexpected="sensitive"),
        lambda d: d["samples"][1]["us"].update(entry=[True, 1]),
        lambda d: d["importsUs"]["p19"].update(unexpected=40),
        lambda d: d["importsUs"]["p18"].pop("apps.server.local"),
        lambda d: d.update(token="forbidden"),
    ],
)
def test_reject_unexpected_profile(alter):
    obj = parse(HERE / "control.json")
    alter(obj)
    with pytest.raises(ValueError):
        report(obj, CONTROL)


def test_reject_repeated_field(tmp_path):
    source = tmp_path / "timing.json"
    source.write_text('{"samples":[],"samples":[]}')
    with pytest.raises(ValueError):
        parse(source)


def test_all_deferred_keeps_first_request_separate():
    file = HERE / "all-deferred.json"
    assert (
        sha256(file.read_bytes()).hexdigest()
        == "cb06ffc799fb73dba828d66a97675bca147af9f8a8443565900103fa66beb811"
    )
    data = parse(file)
    summary = report(data, "8b4fce97610005890b96ab74736b0cad23d6ee08")
    assert summary["candidateMinusBefore"]["wallUs"]["throughFirst"]["faster"] == 19
    assert summary["arms"]["wallUs"]["candidate"]["firstPilot"]["median"] > 10000
