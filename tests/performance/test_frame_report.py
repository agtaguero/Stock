"""Exercise the independent four-way replay without Chromium, files or a model."""

import csv
import io
import json
from pathlib import Path

import pytest

from .frame_report import ORDER, PHASES, TIMES, compare, write_csv
from .test_renderer_timing import capture


def logs(path: Path) -> None:
    for index, tag in enumerate(ORDER):
        source = capture()
        start, end = source[0], source[-1]
        start.update(samples=120, bytes=350376)
        end["samples"] = 120
        observed = tag.startswith("b")
        if not observed:
            del start["timeFrames"]
        rows = [start]
        for phase in PHASES:
            records = [r for r in source if r["phase"] == phase]
            # Give every series distinct timing. Count exact boundary cases separately.
            records[0 if phase == "quiet" else -2]["ready_ms"] = 10 + index
            rows.extend(records[:-1])
            for i in range(100, 120):
                duration = {100: 50, 101: 200, 102: 201}.get(i, 28)
                rows.append(
                    {
                        **records[-2],
                        "sequence": 18129 + i,
                        "next_ms": duration,
                        "interval_ms": 1000 + duration - rows[-1]["next_ms"],
                    }
                )
            last = records[-1]
            last["frames"] = 120
            if observed:
                trace = last["timeline"]
                trace["sent"].extend(i * 1000 + 49 for i in range(100, 120))
                trace["end"] = 119675
                trace["major"].append([102149, 100, 90000, 20000])
            else:
                del last["timeline"]
            sample = last["observation"]
            sample["duration_ms"] = 120500
            sample["samples"].extend(
                [{**sample["samples"][0], "ms": value} for value in [105000, 115000]]
            )
            rows.append(last)
        rows.append(end)
        (path / f"{tag}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))


def test_report_preserves_boundaries_and_excludes_unobserved_event_counts(tmp_path):
    logs(tmp_path)
    result, frames = compare(tmp_path)
    assert len(frames) == 1920
    assert [r["round"] for r in frames[::480]] == list(ORDER)
    a, b = result["groups"]["a.files"], result["groups"]["b.files"]
    assert a["summary"] == b["summary"]
    assert a["over_50"] == {"frames": 12}
    assert b["over_200"]["frames"] == b["over_200"]["major_after"] == 4
    assert b["over_200"]["neither"] == 0
    assert b["all"]["frames"] == 480
    stream = io.StringIO()
    write_csv(frames, stream)
    stream.seek(0)
    rows = list(csv.DictReader(stream))
    assert all(not rows[0][k] for k in TIMES)
    assert {int(r["sent"]) for r in rows if r["sequence"] == "18231"} == {102049}
    assert float(rows[480 + 102]["major"]) == 100.0
    assert rows[480 + 102]["major_before"] in {"0", "0.0"}


@pytest.mark.parametrize(
    "name", ["duplicate", "unobserved", "wrong size", "wrong count", "partial"]
)
def test_report_rejects_incomplete_mixed_or_reused_inputs(name, tmp_path):
    logs(tmp_path)
    path = tmp_path / "b2.jsonl"
    lines = (tmp_path / "b1.jsonl").read_text().splitlines()
    if name == "unobserved":
        lines = (tmp_path / "a1.jsonl").read_text().splitlines()
    if name == "wrong size":
        lines[0] = json.dumps({**json.loads(lines[0]), "bytes": 350375})
    if name == "wrong count":
        for i in (0, -1):
            lines[i] = json.dumps({**json.loads(lines[i]), "samples": 119})
    if name == "partial":
        lines.pop()
    path.write_text("\n".join(lines))
    with pytest.raises(ValueError):
        compare(tmp_path)
