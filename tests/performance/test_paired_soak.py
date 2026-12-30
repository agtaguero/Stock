"""All traces in these tests are synthetic. Real time and live windows are unnecessary."""

import base64
import hashlib
import json
from copy import deepcopy
from pathlib import Path

import pytest

from . import paired_soak as p
from .test_endurance_report import records


def make(method):
    result = []
    for i, r in enumerate(records(3)):
        phase, n = r["phase"], r["cycle"]
        item = {"phase": phase}
        if phase == "start":
            item.update(reviewFiles=True, disclosures=True, references=True, picker=method)
        if phase == "review":
            item.update(
                referenceRows=20000,
                discrepancies=5000,
                missingReferences=5000,
                differenceExamples=6,
                statementRows=4000,
                comparedFields=5,
            )
        item.update(
            ms=r["ms"] + (11 if method == "inline" else 0),
            cycle=n,
            restarts=r["restarts"],
            secondary=r["secondary"],
            ticks=r["ticks"],
        )
        if phase != "closed":
            item.update(
                windows=r["windows"],
                processes=r["processes"],
                pssKiB=250000 + n * (3 if method == "buffer" else 2),
                threads=75,
                descriptors=300,
                subscriptions=r["subscriptions"],
                workerBusy=False,
            )
        if (phase == "idle" and n % 5 == 1) or phase == "closed":
            count = (n + 4) // 5
            item["pickers"] = dict(
                observed=count,
                held=0,
                present=count if method == "buffer" else 0,
                attached=0,
                dialogs=0,
                documents=4,
                nodes=700 + i,
                listeners=415 + i,
                heapKiB=6000 + i,
            )
        result.append(item)
    return result


@pytest.fixture(scope="module")
def sample():
    return {m: make(m) for m in p.METHODS}


def test_csv_regenerates_both_exact_logs(tmp_path, sample):
    for method, rows in sample.items():
        (tmp_path / (method + ".jsonl")).write_bytes(p.serialized(rows))
    runs = p.load(tmp_path)
    raw = p.to_csv(runs)
    assert len(raw.splitlines()) == 2311
    assert p.from_csv(raw) == runs == sample
    stats = p.report(runs)
    assert stats["growth"]["last_30"] == dict(
        buffer_kib=1335, inline_kib=890, difference_kib=445, paired_median_kib=445
    )
    assert stats["growth"]["earlier_30"]["difference_kib"] == 439
    assert stats["windows"]["after_warmup"]["difference_kib"] == 20.5
    assert [v["from"] for v in stats["blocks"]] == list(range(1, 481, 60))
    assert stats["blocks"][-1]["through"] == 480
    assert stats["elapsed_offset"]["idle"]["negative"] == 480
    assert stats["elapsed_offset"]["review"]["median_ms"] == -11
    assert stats["runs"]["buffer"]["all_present_readings"] == 96
    assert stats["runs"]["inline"]["none_present_readings"] == 96
    assert stats["runs"]["buffer"]["after_collection"]["present"] == 96
    assert stats["runs"]["inline"]["after_collection"]["present"] == 0
    assert (
        stats["runs"]["inline"]["sha256"]
        == hashlib.sha256((tmp_path / "inline.jsonl").read_bytes()).hexdigest()
    )
    assert stats["runs"]["buffer"]["ticks"] == 14400
    assert not stats["runs"]["inline"]["playback_exceptions"]


def test_nonzero_after_collection_and_drift_are_observations(sample):
    runs = deepcopy(sample)
    for row in runs["inline"][-3:]:
        row["ticks"] += 1
    runs["inline"][-1]["pickers"]["present"] = 2
    result = p.report(runs)["runs"]["inline"]
    assert result["ticks"] == 14401
    assert result["playback_exceptions"] == [{"cycle": 480, "ticks": 31, "extra": 1}]
    assert result["after_collection"]["present"] == 2


@pytest.mark.parametrize(
    ("i", "key", "bad"),
    [
        (0, "picker", "inline"),
        (0, "references", 1),
        (0, "unknown", "x"),
        (0, "workerBusy", 0),
        (1, "ms", False),
        (1, "ticks", 30),
        (2, "secondary", 0),
        (2, "restarts", 0),
        (3, "comparedFields", True),
        (3, "statementRows", 2000),
        (4, "pickers", {}),
        (4, "pssKiB", 0),
        (4, "threads", -1),
        (4, "workerBusy", True),
        (5, "pickers", {}),
        (6, "ticks", 59),
        (-3, "ms", 28000000),
        (-2, "phase", "review"),
        (-1, "ticks", 0),
    ],
)
def test_incomplete_or_extra_observation_is_not_exported(sample, i, key, bad):
    runs = deepcopy(sample)
    runs["buffer"][i][key] = bad
    with pytest.raises(ValueError):
        p.to_csv(runs)


def test_refuse_csv_with_substitutions(sample):
    raw = p.to_csv(sample)
    for before, after in (
        (b"buffer,start,1000", b"buffer,start,1e3"),
        (b"inline,start", b"buffer,start"),
        (b"threads", b"windows"),
        (b"buffer,start", b"buffer,=1"),
        (b"buffer,idle", b"buffer,idle,"),
    ):
        assert before in raw
        with pytest.raises(ValueError):
            p.from_csv(raw.replace(before, after, 1))
    for cut in (b"", b"\n".join(raw.splitlines()[:-1]) + b"\n", raw + b"\n"):
        with pytest.raises(ValueError):
            p.from_csv(cut)


def test_reject_duplicate_key_in_source(tmp_path, sample):
    raw = p.serialized(sample["buffer"])
    (tmp_path / "buffer.jsonl").write_bytes(
        raw.replace(b'"picker":', b'"picker":"inline","picker":', 1)
    )
    with pytest.raises(ValueError, match="encoding"):
        p.load(tmp_path)


def test_page_contains_only_verified_arrays(sample):
    page = p.render(sample)
    script = page.split("<script>")[1].split("</script>")[0]
    assert (
        "script-src 'sha256-"
        + base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
        + "'"
        in page
    )
    assert "connect-src 'none'" in page and page.count("<script>") == 1
    for text in (
        "fetch(",
        "localStorage",
        "sessionStorage",
        "WebSocket(",
        "XMLHttpRequest",
        ".innerHTML",
        "__PAIR__",
        "__SCRIPT_HASH__",
    ):
        assert text not in page
    data = json.loads(script.split("const trace = ", 1)[1].split("\n", 1)[0].removesuffix(";"))
    assert set(data["idle"]) == set(p.METHODS)
    for rows in data["idle"].values():
        assert len(rows) == 480 and sum(len(row) == 6 for row in rows) == 96
        assert all(len(row) == (6 if index % 5 == 0 else 2) for index, row in enumerate(rows))


def test_committed_records_restore_both_measurements():
    """The two pinned digests were computed on the original unmodified JSONL files."""
    location = Path(__file__).resolve().parents[2] / "docs/evidence/p17"
    runs = p.from_csv((location / "paired.csv").read_bytes())
    expected = {
        "buffer": "7992a8f82e0dc03871f0fe2c4d52d80f87a1909c7aff15d87e8ee497e22f3d98",
        "inline": "91be27db60c792e4b258be120666d1665ffa2ab71b3c278c11bdf9d101b5263c",
    }
    for method, digest in expected.items():
        assert hashlib.sha256(p.serialized(runs[method])).hexdigest() == digest
    report = p.report(runs)
    assert (json.dumps(report, indent=2, ensure_ascii=False) + "\n").encode() == (
        location / "paired.json"
    ).read_bytes()
    assert p.render(runs).encode() == (location / "paired.html").read_bytes()
    assert all(
        group["ticks"] == 14400 and not group["playback_exceptions"]
        for group in report["runs"].values()
    )
    assert report["growth"]["last_30"]["difference_kib"] == 100479.5
    assert report["growth"]["earlier_30"]["difference_kib"] == 96279
