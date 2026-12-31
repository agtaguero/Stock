"""The offline report must match the exercises and the tested CSP template."""

import base64
import hashlib
import json

import pytest

from tests.performance import p2_lab


@pytest.mark.parametrize(
    "change",
    [
        {"user": "do not export"},
        {"assigned": True},
        {"assigned": 19},
        {"externalRequests": False},
        {"spentFen": 1},
        {"zeroInsufficient": 1},
        {"privateReadBlocked": False},
        {"rateABp": 8880},
    ],
)
def test_reject_extra_fields_unchecked_interventions_and_changed_totals(change):
    with pytest.raises(ValueError, match="停止生成"):
        p2_lab.checked(p2_lab.PAIRING | p2_lab.CHECKS | change, p2_lab.PAIRING, p2_lab.CHECKS)


def test_rebuild_the_published_page_from_all_three_exercises():
    outputs = p2_lab.render()
    for filename, body in outputs.items():
        assert (p2_lab.TARGET / filename).read_bytes() == body.encode("utf-8")
    text = outputs["lab.html"]
    payload = json.loads(outputs["lab.json"])
    assert set(payload) == {"market", "pairing", "holdout"}
    assert text.count("<script>") == text.count("</script>") == 1
    script = text.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in text and "connect-src 'none'" in text
    assert json.dumps(payload, separators=(",", ":")) in script
    assert "__P2_REPORT__" not in text and "__SCRIPT_HASH__" not in text
    assert all(entry["externalRequests"] == 0 for entry in payload.values())
    assert "simulatedFeeFen" not in payload["pairing"]
