"""Check clock, settlement units and the offline browser build against the desktop."""

import base64
import hashlib
import json
import re
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path

import pytest

from infrastructure.packaging.minutes.make import assemble, reference
from services.market.imports import parse_daily
from services.market.instruments import SHANGHAI


def test_minutes_offline_payload_matches_the_release_calendar():
    ref = reference()
    assert len(ref["pairs"]) == 238
    assert ref["pairs"][:1] == [("09:30", "09:31")]
    assert ref["pairs"][119:121] == [("11:29", "11:30"), ("13:00", "13:01")]
    assert ref["pairs"][-1] == ("14:57", "15:00")
    assert "20230825" in ref["sessions"] and "20251001" not in ref["sessions"]
    page = assemble()
    assert all(marker not in page for marker in ["__SCRIPT__", "__HASH__", "<script src"])
    assert "connect-src 'none'" in page and "form-action 'none'" in page
    (code,) = re.findall(r'<script type="module">(.*?)</script>', page, re.S)
    digest = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in page
    assert json.dumps(ref, separators=(",", ":")) in code
    for unavailable in (
        "fetch(",
        "XMLHttpRequest",
        "WebSocket(",
        "localStorage",
        "indexedDB",
        ".innerHTML",
    ):
        assert unavailable not in code


@pytest.mark.skipif(shutil.which("node") is None, reason="Node required for the offline tool")
def test_minutes_example_and_malformed_files_are_checked_before_daily_comparison():
    root = Path(__file__).resolve().parents[2]
    task = subprocess.run(
        ["node", root / "tests/platform/minutes.mjs"],
        cwd=root,
        capture_output=True,
        check=True,
        input=json.dumps(reference()).encode(),
        timeout=30,
    )
    batch = parse_daily(task.stdout, now=datetime(2026, 1, 1, tzinfo=SHANGHAI))
    assert len(batch.rows) == 1 and not batch.duplicates
    (row,) = batch.rows
    assert row.symbol == "304999.SZ" and row.trade_date == date(2025, 12, 26)
    assert (row.open_fen, row.high_fen, row.low_fen, row.close_fen) == (1195, 1213, 1194, 1210)
    assert row.volume_shares == 118000 and row.amount_fen == 142068200
