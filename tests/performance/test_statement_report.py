"""Generating the offline page must not bypass replay validation or expose file names."""

import base64
import hashlib
import json

import pytest

from .statement_report import BLOCKS, compact, render
from .test_statement_memory import series


def logs(folder):
    name_index = 0
    for block in BLOCKS:
        for name in block:
            rows = series(1200, "disclosures", "object" if name[0] in "ap" else "string")
            rows[0]["note"] = "</script>PRIVATE"
            rows[1]["pssKiB"] += name_index
            name_index += 1
            (folder / f"{name}.jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows))


def test_memory_page_uses_only_whitelisted_counters(tmp_path):
    logs(tmp_path)
    for installed in [False, True]:
        page = render(tmp_path, installed=installed)
        assert ('"q2":{' in page) is installed
        assert page.count('"samples":[') == (12 if installed else 8)
        assert "PRIVATE" not in page and str(tmp_path) not in page and ".jsonl" not in page
        assert "connect-src 'none'" in page and "https://" not in page
        assert "__SERIES__" not in page and "__SCRIPT_HASH__" not in page
        script = page.partition("<script>")[2].partition("</script>")[0]
        digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode("ascii")
        assert f"script-src 'sha256-{digest}'" in page


def test_keep_sampling_schedule_and_distinguish_memory_from_elapsed_time():
    rows = series(1200, "disclosures", "object")
    out = compact(rows, payload="object")
    assert out["time"] == [100, 100, 100]
    samples = out["samples"]
    assert len(samples) == 66
    assert samples[0] == [0, 200, 40, 40, 40, None]
    assert samples[1] == [2400, 320, 40, 40, 40, 100000]
    assert samples[60] == [144000, 1500, 40, 40, 40, 100000]
    assert samples[-1] == [204000, 3940, 40, 40, 40, None]


def test_reject_short_or_mixed_runs_and_missing_samples():
    for rows in [
        series(40, "disclosures", "string"),
        series(1200, "income", "string"),
        series(1200, "disclosures", "object"),
        series(1200, "disclosures", "string")[:-1],
    ]:
        with pytest.raises(ValueError):
            compact(rows, payload="string")


def test_do_not_use_same_file_as_an_independent_trial(tmp_path):
    logs(tmp_path)
    (tmp_path / "b2.jsonl").unlink()
    (tmp_path / "b2.jsonl").hardlink_to(tmp_path / "b1.jsonl")
    with pytest.raises(ValueError, match="twice"):
        render(tmp_path)
