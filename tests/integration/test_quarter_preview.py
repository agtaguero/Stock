"""Validate the quarter checker and the exact same CSV through the income review."""

import base64
import hashlib
import shutil
import subprocess
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from infrastructure.packaging.quarters.make import assemble
from services.market.income import review_income

ROOT = Path(__file__).resolve().parents[2]
EXHIBITS = ROOT / "docs/evidence/p17"


def test_only_inline_script_matches_public_file():
    page = assemble()
    assert page.encode() == (EXHIBITS / "quarters.html").read_bytes()
    assert "connect-src 'none'" in page and "default-src 'none'" in page
    assert page.count("<script") == 1
    source = page.split('<script type="module">')[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(source.encode()).digest()).decode()
    assert f"'sha256-{digest}'" in page
    for pattern in (
        "localStorage",
        "sessionStorage",
        "indexedDB",
        "fetch(",
        "WebSocket(",
        ".innerHTML",
        "import ",
        "__HASH__",
        "__SCRIPT__",
    ):
        assert pattern not in source


@pytest.mark.skipif(shutil.which("node") is None, reason="Node required for the offline tool")
def test_quarter_differences_and_permutations_using_downloaded_template():
    result = subprocess.run(
        ["node", ROOT / "tests/platform/quarters.mjs"],
        cwd=ROOT,
        capture_output=True,
        check=True,
        timeout=30,
    )
    assert result.stdout == (EXHIBITS / "examples/13-fictional-quarters.csv").read_bytes()
    factors = {"元": 1, "万元": 10000, "百万元": 1000000, "亿元": 100000000}
    for title in ["归属于母公司股东的净利润", "归母净利润", "归属于母公司所有者的净利润"]:
        sample = result.stdout.replace("归属于母公司股东的净利润".encode(), title.encode())
        review = review_income(sample, today=date(2025, 4, 26))
        assert review.format == "disclosure" and review.duplicates == 0
        assert len(review.entries) == 7
        assert all(
            row.report == 1 and row.actual and row.parent is not None for row in review.entries
        )
        assert sum(row.actual < "2025-04-26" for row in review.entries) == 3
        values = [Decimal(row.parent) * factors[row.profit_unit] for row in review.entries]
        assert values == [300000, 900000, 700000, -100000, 500000, 300000, 800000]
        assert [values[3], *(values[i] - values[i - 1] for i in (4, 5, 6))] == [
            -100000,
            600000,
            -200000,
            500000,
        ]
