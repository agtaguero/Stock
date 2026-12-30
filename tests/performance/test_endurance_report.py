"""Synthetic traces only. No desktop, network, system counters or long wait are needed."""

import base64
import hashlib
import json
from pathlib import Path

import pytest

from . import endurance_report as report
from .summary import soak


def records(workload: int, seed: int = 0) -> list[dict]:
    rows = []

    def sample(name: str, number: int, ms: int) -> dict:
        done = number - int(name == "playing")
        row = {
            "phase": name,
            "ms": ms,
            "cycle": number,
            "ticks": done * 30,
            "restarts": (done + 19) // 20,
            "secondary": (done + 4) // 5,
        }
        if name != "closed":
            row.update(
                windows=1 + int(name == "multiple"),
                processes=7,
                pssKiB=410_000 + seed * 4096 + (number % 11) * 1024,
                threads=75,
                descriptors=312,
                workerBusy=False,
                subscriptions=int(name == "playing"),
            )
        rows.append(row)
        return row

    start = sample("start", 0, 1000)
    for key in report.FLAGS[:workload]:
        start[key] = True
    for i in range(1, 481):
        now = (i - 1) * 60000
        sample("playing", i, now + 2000)
        if i % 5 == 1:
            sample("multiple", i, now + 35000)
            if workload:
                review = sample("review", i, now + 40000)
                if workload >= 2:
                    review.update(statementRows=4000, comparedFields=5)
                if workload == 3:
                    review.update(
                        referenceRows=20000,
                        discrepancies=5000,
                        missingReferences=5000,
                        differenceExamples=6,
                    )
        sample("idle", i, now + 60000)
    sample("end", 480, 28800001)
    sample("closed", 480, 28800100)
    return rows


def save(root: Path, workload: int, seed: int, version: str, name: str) -> None:
    target = root / f"Stock-{version}-measurements" / name
    target.parent.mkdir(parents=True, exist_ok=True)
    rows = records(workload, seed)
    rows[0]["extra"] = "never copied into the HTML"
    summary = soak(rows)
    if not workload:
        del summary["review_files"], summary["verified_file_reviews"]
    target.with_suffix(".jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    output = {"P1.6": "p16-soak.json", "P1.7": "p17-soak.json"}.get(version, target.stem + ".json")
    target.with_name(output).write_text(json.dumps(summary))


def test_archive_paths_and_script_digest(tmp_path):
    for seed, (version, name, level) in enumerate(report.RUNS.values()):
        save(tmp_path, level, seed, version, name)
    page = report.render(tmp_path)
    script = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert "sha256-" + digest in page
    assert "never copied" not in page and "__SAMPLES__" not in page
    assert "connect-src 'none'" in page
    save(tmp_path, 1, 1, "P1.5", "ubuntu/final-soak")
    with pytest.raises(ValueError, match="reused"):
        report.collect(tmp_path)


def test_only_complete_checked_logs():
    rows = records(3)
    stats = soak(rows)
    result = report.compact(rows, stats, 3)
    assert len(result) == 2 + 480 * 2 + 2 * 96
    assert result[-1][0] == 5 and result[-1][-3:] == [24, 96, 14400]
    assert all(len(item) == 12 for item in result)
    with pytest.raises(ValueError, match="workload"):
        report.compact(rows, stats, 2)
    with pytest.raises(ValueError, match="summary"):
        report.compact(rows, dict(stats, cycles=481), 3)
    for broken in [rows[:-1], rows[:1] + rows[2:], rows[:3] + rows[4:]]:
        with pytest.raises(ValueError):
            report.compact(broken, stats, 3)


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("ticks", 2),
        ("cycle", 9),
        ("threads", True),
        ("secondary", 3),
        ("subscriptions", 0),
        ("descriptors", 2**54),
    ],
)
def test_invalid_counters_in_playback(key, value):
    rows = records(2)
    rows[1][key] = value
    with pytest.raises(ValueError):
        report.compact(rows, soak(rows), 2)
