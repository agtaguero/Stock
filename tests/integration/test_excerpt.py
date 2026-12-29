"""The standalone paste helper must produce a disclosure file the service can actually read."""

import shutil
import subprocess
from pathlib import Path

import pytest

from services.market.income import review_income


@pytest.mark.skipif(shutil.which("node") is None, reason="The local helper needs Node to build")
def test_disclosure_paste_to_local_income_protocol() -> None:
    project = Path(__file__).resolve().parents[2]
    result = subprocess.run(
        ["node", project / "tests/platform/excerpt.mjs"],
        capture_output=True,
        check=True,
        cwd=project,
        timeout=15,
    )
    assert result.stdout.startswith(b"\xef\xbb\xbf")
    report = review_income(result.stdout)
    assert report.format == "disclosure"
    assert len(report.entries) == 3 and not report.duplicates
    assert [row.residual for row in report.entries] == ["0.000001", "0", None]
    assert report.entries[0].profit_unit == "万元"
    assert report.entries[0].diluted == "0.8"
    assert report.entries[1].minority == "0"
    assert report.entries[2].parent is None and report.entries[2].basic == "0"
