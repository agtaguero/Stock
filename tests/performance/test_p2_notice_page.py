"""Check that the offline notice preview matches the test journal, byte for byte."""

import base64
import hashlib
import json

from .p2_notices import TARGET, render


def test_only_reviewed_synthetic_snapshots_reach_the_notice_page():
    files = render()
    assert set(files) == {"notices.html", "notices.json"}
    for name, text in files.items():
        assert (TARGET / name).read_bytes() == text.encode("utf-8")
    data = json.loads(files["notices.json"])
    page = files["notices.html"]
    assert len(data["cases"]) == 9
    assert page.count("<script>") == page.count("</script>") == 1
    script = page.partition("<script>")[2].partition("</script>")[0]
    assert json.dumps(data, separators=(",", ":")) in script
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in page
    for policy in ("default-src", "connect-src", "img-src", "base-uri", "form-action"):
        assert f"{policy} 'none'" in page
    assert "__NOTICES__" not in page and "__SCRIPT_HASH__" not in page
