"""Pin the order, isolate pilot measurements and exclude unreviewed diagnostics."""

from hashlib import sha256

import pytest

from .startup_desktop import ARMS, ORDER, PINS, ROUNDS
from .startup_report import HERE, parse, report

CONTROL = "c706c217c7dd47ff00c4f4e6cb46bf2b6506262a"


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
