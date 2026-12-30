"""Display values keep their precision. They cannot substitute for a complete daily export."""

import base64
import hashlib
import json
import shutil
import subprocess
from datetime import datetime
from pathlib import Path

import pytest

from infrastructure.packaging.precision.make import assemble
from infrastructure.packaging.standalone import calendar
from services.market.imports import DailyImportError, parse_daily
from services.market.instruments import SHANGHAI

ROOT = Path(__file__).resolve().parents[2]
NOTES = ROOT / "docs/evidence/p17"


@pytest.mark.parametrize("sample", ["14-fictional-display-a", "15-fictional-display-b"])
def test_display_examples_are_not_import_files(sample):
    content = (NOTES / "examples" / (sample + ".csv")).read_bytes()
    with pytest.raises(DailyImportError, match="日线模板"):
        parse_daily(content, now=datetime(2026, 1, 5, tzinfo=SHANGHAI))


def test_precision_page_is_reproducible_and_self_contained():
    page = assemble()
    assert page.encode() == (NOTES / "precision.html").read_bytes()
    assert "connect-src 'none'" in page and "default-src 'none'" in page
    assert page.count("<script") == 1
    js = page.split('<script type="module">')[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in page
    assert json.dumps(calendar(), separators=(",", ":")) in js
    for pattern in (
        "fetch(",
        "XMLHttpRequest",
        "WebSocket(",
        "localStorage",
        "sessionStorage",
        "indexedDB",
        ".innerHTML",
        "import ",
        "__HASH__",
        "__SCRIPT__",
        "http://",
        "https://",
    ):
        assert pattern not in page


@pytest.mark.skipif(shutil.which("node") is None, reason="Requires Node")
def test_unit_hypotheses_dates_zero_and_integer_rounding():
    result = subprocess.run(
        ["node", ROOT / "tests/platform/precision.mjs"],
        cwd=ROOT,
        capture_output=True,
        check=True,
        input=json.dumps(calendar()).encode(),
        timeout=30,
    )
    assert result.stdout == b"ok\n"
