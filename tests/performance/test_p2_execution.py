"""Rebuild the isolated exercise. Never let browser edits change the frozen record."""

import base64
import hashlib
import json
from copy import deepcopy

import pytest

from services.simulation.p2_audit import review

from .p2_execution import TARGET, render


def test_page_contains_only_the_sixty_verified_synthetic_cells():
    artifacts = render()
    for filename, text in artifacts.items():
        assert (TARGET / filename).read_bytes() == text.encode()
    data = json.loads(artifacts["execution.json"])
    assert data["outbound"] == data["brokerOrders"] == 0
    assert data["personalRecords"] is None
    assert len(data["runs"]) == 12 and sum(len(r["rows"]) for r in data["runs"]) == 60
    html = artifacts["execution.html"]
    assert html.count("<script>") == html.count("</script>") == 1
    script = html.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in html
    assert "connect-src 'none'" in html
    assert "__EXERCISE__" not in html
    assert not any(text in html for text in ("https://", "http://", "localStorage", "fetch("))


def test_d_rejects_any_changed_amount_cause_time_or_attempt():
    run = json.loads((TARGET / "execution.json").read_bytes())["runs"][3]
    assert run["capital"] == 200000 and run["channel"] == "both"
    original = run["rows"]
    for edit in (
        lambda rows: rows[0]["buy"]["steps"][1].update(reason="filled"),
        lambda rows: rows[1]["sell"]["steps"].pop(0),
        lambda rows: rows[1]["buy"]["steps"][0].update(free_fen=0),
        lambda rows: rows[1].update(startSeconds=100),
        lambda rows: rows[1]["sell"].update(navFen=0),
        lambda rows: rows[2].update(sell=rows[0]["sell"]),
        lambda rows: rows[3]["buy"].update(feesFen=False),
        lambda rows: rows.pop(4),
    ):
        changed = deepcopy(original)
        edit(changed)
        with pytest.raises(ValueError):
            review(200000, "both", changed)
