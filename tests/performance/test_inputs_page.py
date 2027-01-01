"""Publish exactly the two independently verified, complete four-way groups."""

import base64
import hashlib
import json
from unittest.mock import patch

import pytest

from . import inputs_page
from .inputs_p19 import TRIALS


def test_all_eight_desktop_traces_reproduce_the_offline_page():
    text = inputs_page.render()
    assert (inputs_page.ROOT.parent / "performance.html").read_bytes() == text.encode()
    assert text.count("<script>") == text.count("</script>") == 1
    script = text.partition("<script>")[2].partition("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in text
    assert "__SCRIPT_HASH__" not in text and "__TRIALS__" not in text
    for policy in ("default-src", "connect-src", "img-src", "form-action", "base-uri"):
        assert f"{policy} 'none'" in text
    payload = json.loads(script.partition("const batches = ")[2].partition("\n")[0])
    assert len(payload) == 2
    seen = set()
    for i, group in enumerate(payload, start=1):
        batch = inputs_page.ROOT / f"batch{i}"
        full = json.loads((batch / "summary.json").read_bytes())
        assert group.keys() == full.keys() == TRIALS.keys()
        for k, record in group.items():
            seen.add(record["sha256_jsonl"])
            for phase in ("normal_intervals_us", "restart_intervals_us"):
                original = full[k][phase]
                assert record[phase]["missing_count"] == len(original["missed"])
                assert record[phase]["missed"] == original["missed"][:12]
                assert record[phase]["long"] == sorted(original["long"], key=lambda t: -t[3])[:12]
    assert len(seen) == 8


def test_cannot_present_the_same_eight_hours_as_a_second_trial():
    one = json.loads((inputs_page.ROOT / "batch1/summary.json").read_bytes())
    with (
        patch.object(inputs_page, "report", return_value=one),
        pytest.raises(ValueError, match="Repeated"),
    ):
        inputs_page.render()
