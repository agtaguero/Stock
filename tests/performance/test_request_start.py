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
