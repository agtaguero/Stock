"""Reconcile the standalone weekly examples with the installed daily importer."""

import base64
import hashlib
import json
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path

import pytest

from infrastructure.packaging.standalone import calendar
from infrastructure.packaging.weekly.make import assemble
from services.market.imports import DailyImportError, parse_daily
from services.market.instruments import SHANGHAI


def test_explicit_week_period_is_refused_by_desktop_even_with_plain_decimals():
    root = Path(__file__).resolve().parents[2]
    sample = (root / "docs/evidence/p17/examples/12-fictional-weekly.csv").read_bytes()
    assert b",freq" in sample and sample.count(b",week") == 3
    for data in [sample, sample.replace(b"1.285300e+06", b"1285300")]:
        with pytest.raises(DailyImportError, match="日线模板"):
            parse_daily(data, now=datetime(2026, 1, 3, tzinfo=SHANGHAI))


def test_weekly_page_includes_only_local_data_and_one_verified_script():
    page = assemble()
    path = Path(__file__).resolve().parents[2] / "docs/evidence/p17/weekly.html"
    assert page.encode() == path.read_bytes()
    assert "connect-src 'none'" in page and "default-src 'none'" in page
    assert page.count("<script") == 1
    code = page.split('<script type="module">')[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in page
    assert json.dumps(calendar(), separators=(",", ":")) in code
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
    ):
        assert pattern not in code


@pytest.mark.skipif(shutil.which("node") is None, reason="Node required for the offline tool")
def test_weekly_partial_samples_half_steps_and_units_across_years():
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run(
        ["node", root / "tests/platform/weekly.mjs"],
        cwd=root,
        capture_output=True,
        check=True,
        input=json.dumps(calendar()).encode(),
        timeout=30,
    )
    fixture = root / "docs/evidence/p17/examples/11-fictional-daily.csv"
    assert result.stdout == fixture.read_bytes()
    batch = parse_daily(result.stdout, now=datetime(2026, 1, 3, tzinfo=SHANGHAI))
    assert len(batch.rows) == 10 and not batch.duplicates
    assert all(r.symbol == "304999.SZ" for r in batch.rows)
    week = batch.rows[2:7]
    assert week[0].trade_date == date(2025, 12, 22)
    assert week[-1].trade_date == date(2025, 12, 26)
    assert week[0].open_fen == 1200 and week[-1].close_fen == 1214
    assert max(r.high_fen for r in week) == 1228
    assert min(r.low_fen for r in week) == 1176
    assert sum(r.volume_shares for r in week) == 107000000
    assert sum(r.amount_fen or 0 for r in week) == 128530040000
    assert week[2].pre_close_fen == 1190
    assert week[1].close_fen == 1204
    assert sum("前收不同于上一日收盘" in warning for warning in batch.warnings) == 1
    assert sum(r.amount_fen or 0 for r in batch.rows[7:]) == 66520000000
