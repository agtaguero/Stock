import base64
import hashlib
import json
import re
from email import policy
from email.parser import BytesParser

from services.following.p2_queue import Message, Watch

from .p2_transport_page import PAGE, example, page


def test_delivery_clock_matches_synthetic_peer_and_rebuilds():
    content = page()
    assert PAGE.read_bytes() == content.encode()
    script = content.partition("<script>")[2].partition("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in content
    match = re.search(r"const events = (\{[^\r\n]*\})", script)
    assert match
    cases = json.loads(match[1])
    assert len(cases) == 8
    for m in (*Message, *Watch):
        r = cases[m.value]
        raw = base64.b64decode(r["eml"], validate=True)
        assert raw == example(m)
        mail = BytesParser(policy=policy.default).parsebytes(raw)
        assert mail.get_content().strip().replace("\r\n", "\n") == r["body"]
        assert r["title"] in mail["Subject"]
        assert (r["phone"] is not None) == (m is Message.BUY_ORDER)
        assert "relay_id" not in r and "scope" not in r
