"""The companion uses the desktop calendar, daily conventions and exact decimal rounding."""

import base64
import hashlib
import json
import re
import shutil
import subprocess
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import pytest

from infrastructure.packaging.cash.make import assemble
from infrastructure.packaging.standalone import calendar
from services.market.imports import parse_daily
from services.market.instruments import SHANGHAI

ROOT = Path(__file__).resolve().parents[2]


def test_cash_review_is_an_offline_page():
    content = assemble()
    assert "connect-src 'none'" in content and "form-action 'none'" in content
    (source,) = re.findall(r'<script type="module">(.*?)</script>', content, re.S)
    digest = base64.b64encode(hashlib.sha256(source.encode()).digest()).decode()
    assert f"'sha256-{digest}'" in content
    assert json.dumps(calendar(), separators=(",", ":")) in source
    for unexpected in [
        "__HASH__",
        "__SCRIPT__",
        "localStorage",
        "fetch(",
        "XMLHttpRequest",
        "<script src",
        "indexedDB",
        "WebSocket",
        "sessionStorage",
    ]:
        assert unexpected not in content


def cases():
    def price(x):
        return x.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    def percent(close, ref):
        v = price(100 * (close - ref) / ref)
        return f"{v:+.2f}%" if v else "0.00%"

    for i in (1, 2, 3, 5, 10, 23, 46, 93, 117, 210, 390, 710):
        for j in range(20):
            for side in (-1, 0, 1):
                old = Decimal(i) + Decimal("0.37")
                ten = Decimal(j) / 10 + Decimal("0.05") + Decimal(side) / 10**12
                rounded = price(old - ten / 10)
                ref = rounded + Decimal(side) / 100
                end = old - Decimal(j) / 100
                yield {
                    "input": {"old": str(old), "ten": str(ten), "ref": str(ref), "end": str(end)},
                    "output": {
                        "same": ref == rounded,
                        "rounded": str(rounded),
                        "tie": side == 0,
                        "byFile": percent(end, ref),
                        "byClose": percent(end, old),
                    },
                }


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_cash_and_exported_prices_are_read_without_backfilling():
    data = {"calendar": calendar(), "boundaries": list(cases())}
    finished = subprocess.run(
        ["node", ROOT / "tests/platform/cash.mjs"],
        input=json.dumps(data).encode(),
        capture_output=True,
        timeout=20,
    )
    assert finished.returncode == 0, finished.stderr.decode()
    report = json.loads(finished.stdout)
    assert report["boundaries"] == 720
    folder = ROOT / "docs/evidence/p17/examples"
    for filename in ("08-fictional-reference.csv", "09-fictional-crosscheck.csv"):
        parsed = parse_daily(
            (folder / filename).read_bytes(), now=datetime(2026, 1, 5, tzinfo=SHANGHAI)
        )
        first, second, third = parsed.rows
        assert second.pre_close_fen is not None
        for field, value in [
            ("prev", first.close_fen),
            ("ref", second.pre_close_fen),
            ("end", second.close_fen),
        ]:
            assert Decimal(report["base"][field]) * 100 == value
        assert third.pre_close_fen is None
        assert parsed.discrepancy_count == int(filename.startswith("08"))
        assert any("前收不同" in line for line in parsed.warnings)
