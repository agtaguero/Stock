"""Simulated observations only, always confined to pytest's disposable directory."""

import json
from itertools import accumulate

import pytest

from .cadence_report import PAUSES, load_series, render, suspended, uninterrupted
from .test_continuous import session
from .test_summary import load_logs


def preview(workload="preview"):
    logs = load_logs(local=True)
    result = []
    for record in logs:
        if record.get("kind") == "complete":
            result.extend(dict(result[-1], sequence=18229 + i) for i in range(20))
            record["frames"] = 120
        elif record["phase"] in ("setup", "end"):
            record.update(samples=120, workload=workload)
        result.append(record)
    return result


def stopped():
    for ms in PAUSES:
        gaps = [1000, 1000, max(ms, 1000)] + [1000] * 14
        drift = list(accumulate(gap - 1000 for gap in gaps[2:]))
        yield dict(pause_ms=ms, stopped_ms=ms, count=18, gaps_ms=gaps, drift_ms=drift)


def test_chart_uses_distinct_transfer_and_display_series():
    result = load_series(preview(), "preview")
    assert result["both"]["display"] == [0] * 120
    assert result["both"]["ipc"] == [0] + [49] * 119
    with pytest.raises(ValueError):
        load_series(preview(), "compare")
    with pytest.raises(ValueError):
        load_series(preview()[:-1], "preview")
    with pytest.raises(ValueError):
        load_series(load_logs(True), "preview")


@pytest.mark.parametrize(
    "patch",
    [
        dict(gaps_ms=[1000] * 16),
        dict(stopped_ms=0),
        dict(stopped_ms=False),
        dict(pause_ms=1),
        dict(drift_ms=[0] * 15),
        dict(drift_ms=[float("nan")] * 15),
        dict(count=19),
    ],
)
def test_partial_or_inconsistent_pause_is_never_plotted(patch):
    rows = list(stopped())
    rows[1].update(patch)
    with pytest.raises(ValueError):
        suspended(rows)
    with pytest.raises(ValueError):
        suspended(rows[:-1])


def test_uninterrupted_requires_the_whole_matching_session():
    with pytest.raises(ValueError):
        uninterrupted(session(), "display")
    rows = session(count=10072)
    assert uninterrupted(rows, "display")[:3] == [0, 70, 0]
    with pytest.raises(ValueError):
        uninterrupted(rows, "bridge")


def test_static_report_ignores_extra_log_fields_and_never_requires_network(tmp_path):
    short = tmp_path / "clock"
    short.mkdir()

    def write(key, rows):
        rows[0]["unused"] = "</script>OMIT_ME"
        path = short / f"{key}.jsonl"
        path.write_text("".join(json.dumps(row) + "\n" for row in rows))

    for version in ("p14", "first", "final"):
        write(version + "-preview", preview())
        if version != "p14":
            write(version + "-compare", preview("compare"))
            for n in ("1", "2"):
                write(version + "-" + n, list(stopped()))
    page = render(tmp_path, False)
    assert "OMIT_ME" not in page
    assert "default-src 'none'" in page
    payload = json.loads(page.split('type="application/json">')[1].split("</script>")[0])
    assert payload["long"] == payload["frames"] == {}
    assert payload["pauses"]["first-1"]["1350"]["drift"] == [0] + [350] * 15
    assert payload["loads"]["final-compare"]["both"]["files"] == 1
    with pytest.raises(FileNotFoundError):
        render(tmp_path, True)

    short = tmp_path / "continuous"
    short.mkdir()
    for mode, count in (("bridge", 28200), ("display", 10072)):
        observations = session(mode, count)
        for n, version in enumerate(("first", "final")):
            if mode == "display":
                observations[1].update(ready_ms=11 + n, next_ms=33 + n)
            write(f"{version}-{mode}", observations)
    full = render(tmp_path, True)
    assert "OMIT_ME" not in full
    payload = json.loads(full.split('type="application/json">')[1].split("</script>")[0])
    for n, version in enumerate(("first", "final")):
        frames = payload["frames"][version]
        assert len(frames) == 10072 and frames[0] == [11 + n, 33 + n] and frames[-1] == [20, 34]
        for mode, count in (("bridge", 28200), ("display", 10072)):
            points = payload["long"][mode][version]
            assert len(points) == count and points[:3] == [0, 70, 0]
    del observations[1]["next_ms"]
    write("first-display", observations)
    with pytest.raises(ValueError):
        render(tmp_path, True)
