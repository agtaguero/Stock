"""Replay both fixed experiments. Reject edited counters, incomplete pairs and extra fields."""

from hashlib import sha256

import pytest

from .request_start import parse, report
from .startup_report import HERE

HARNESS = "5dca3c86e2eee739bc61aa78ff795ed7230580eb"


@pytest.mark.parametrize(
    ("run", "digest", "start", "first", "through", "cpu"),
    [
        (
            1,
            "dea15b1fd5c534b9dbdf0e2849b32e97383120abc5cde9adcdfad156c56efdce",
            4786.5,
            -3561.5,
            1107,
            -3.5,
        ),
        (
            2,
            "90b8da00d566a92e61309bbe6cb73cc496340c072c94bde03879a1f3a04a80f5",
            7759.5,
            -3147.5,
            3857.5,
            4051.5,
        ),
    ],
)
def test_ten_first_invalid_requests(run, digest, start, first, through, cpu):
    path = HERE / f"requests-{run}.json"
    assert sha256(path.read_bytes()).hexdigest() == digest
    record = parse(path)
    assert record["harness"] == HARNESS
    values = report(record)
    times = values["wallUs"]
    assert times["start"]["paired"]["median"] == start
    assert times["firstBodies"]["paired"]["median"] == first
    assert times["firstBodies"]["faster"] == 20
    assert times["throughBodies"]["paired"]["median"] == through
    assert values["cpuUs"]["throughBodies"]["paired"]["median"] == cpu


@pytest.mark.parametrize(
    "edit",
    [
        lambda v: v["samples"].pop(),
        lambda v: v["commits"].update(after=v["commits"]["before"]),
        lambda v: v["warm"]["before"].update(firstBodiesWarnings=0),
        lambda v: v["warm"]["after"].update(secondBodiesWarnings=False),
        lambda v: v["samples"][0].update(arm="after"),
        lambda v: v["samples"][1].update(round=True),
        lambda v: v["samples"][2]["data"].update(firstBodiesWarnings=1),
        lambda v: v["samples"][3]["data"].update(firstBodies=[42]),
        lambda v: v["samples"][4]["data"].update(routes=[True, 1]),
        lambda v: v["samples"][5]["data"].update(note="unapproved"),
        lambda v: v.update(paths=[]),
    ],
)
def test_no_new_metadata_reordered_steps_or_warnings(edit):
    record = parse(HERE / "requests-2.json")
    edit(record)
    with pytest.raises(ValueError):
        report(record)


def test_lazy_study_is_independent_requires_zero_warnings_and_includes_first_use():
    from .request_start import BASE, PILOT_PINS

    record = parse(HERE / "requests-1.json")
    with pytest.raises(ValueError):
        report(record, pilot=True)
    record["commits"] = dict(PILOT_PINS)
    with pytest.raises(ValueError):
        report(record, pilot=True)
    for entry in [*record["warm"].values(), *(item["data"] for item in record["samples"])]:
        entry["firstBodiesWarnings"] = 0
    with pytest.raises(ValueError):
        report(record)
    values = report(record, pilot=True)
    b = [item["data"] for item in record["samples"] if item["arm"] == "after"]
    expected = max(sum(row[k][0] for k in (*BASE, "firstPilot")) for row in b)
    assert values["wallUs"]["throughPilot"]["after"]["max"] == expected
    assert values["cpuUs"]["secondPilot"]["after"]["max"] == max(r["secondPilot"][1] for r in b)


@pytest.mark.parametrize(
    ("run", "digest", "start", "faster", "p95", "first", "through", "cpu"),
    [
        (
            1,
            "1761a9bbca19460f9de2823829fe75bbe30976ee26949d28b9c16e83e1fc17af",
            -10991.5,
            19,
            498734,
            10087,
            -1099.5,
            -11176.5,
        ),
        (
            2,
            "38f5e4fcbfeecfb03c05e984bc28d5ef4fedcd36e134d32fff2efe5946bcc15b",
            -9136,
            17,
            790371,
            9821,
            565.5,
            -9579.5,
        ),
    ],
)
def test_pilot_paired_observations(run, digest, start, faster, p95, first, through, cpu):
    path = HERE / f"pilot{run}.json"
    assert sha256(path.read_bytes()).hexdigest() == digest
    record = parse(path)
    assert record["harness"] == "170349249da25373522a8b81dc7f26c3ab8ec872"
    stats = report(record, pilot=True)
    times = stats["wallUs"]
    assert times["start"]["paired"]["median"] == start
    assert times["start"]["faster"] == faster
    assert times["start"]["after"]["p95"] == p95
    assert times["firstPilot"]["paired"]["median"] == first
    assert times["firstPilot"]["faster"] == 0
    assert times["throughPilot"]["paired"]["median"] == through
    assert stats["cpuUs"]["start"]["paired"]["median"] == cpu
