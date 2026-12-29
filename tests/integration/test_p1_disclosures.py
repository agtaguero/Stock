"""P0 handover. Check repeat delivery and correction evidence, without creating a task."""

import json
import secrets
from collections import Counter
from dataclasses import replace
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from apps.server.api import build_api
from apps.server.realtime import DATASET
from services.market.fixture import BY_SYMBOL
from services.market.fundamentals import Report, lookup, quarterly

EXAMPLE = Path(__file__).parents[2] / "services" / "research" / "disclosures.json"


@pytest.fixture
def example():
    block = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    assert block["schema"] == 1 and block["source"] == "fixture"
    assert block["dataset"] == DATASET
    assert {key for key, allowed in block["permissions"].items() if allowed} == {
        "local_display",
        "local_calculation",
    }
    return block


def test_report_delivered_three_times_then_corrected(example):
    first, second = example["versions"]
    versions = {v["eventId"]: Report.parse(v["report"]) for v in example["versions"]}
    original, corrected = tuple(versions.values())
    assert [original, corrected] == [
        r for r in quarterly(BY_SYMBOL["DEMO05"]) if r.field == "归母净利润"
    ]
    assert first["replaces"] is None and second["replaces"] == first["eventId"]
    assert all(v["kind"] == "announcement" for v in [first, second])
    for event_id, r in versions.items():
        assert event_id == (
            f"{r.source}/{r.instrument_id}/financial/{r.report_date}/{r.field}/{r.revision}"
        )
    received = []
    receipts = example["deliveries"]
    assert [d["sequence"] for d in receipts] == [1, 2, 3, 4]
    assert Counter(d["eventId"] for d in receipts) == {first["eventId"]: 3, second["eventId"]: 1}
    for i, delivery in enumerate(receipts):
        item = versions[delivery["eventId"]]
        now = datetime.fromisoformat(delivery["delivered_at"])
        assert item.timing.visible(now)
        received.append(item)
        assert lookup(received, now) == (original if i < 3 else corrected)
    for when in ["11:12:00", "11:12:03", "11:12:07"]:
        assert lookup(received, datetime.fromisoformat("2026-12-29T" + when + "+08:00")) == original
    # A conflicting repeat of the same version must never silently win.
    with pytest.raises(ValueError, match="同版"):
        lookup([*received, replace(original, value_fen=0)], corrected.timing.available_at)


def test_event_ids_and_catalogue_access_survive_restart(tmp_path, example):
    key = secrets.token_urlsafe(32)
    correction = example["versions"][1]
    catalogue = example["catalogue"]
    assert catalogue["body"] is catalogue["model_input"] is False
    assert set(catalogue["allow"]) == {"title", "eventId", "publishedDate", "received", "available"}
    instances = set()
    results = []
    for _ in range(2):
        with TestClient(
            build_api(tmp_path, key), headers={"Authorization": "Bearer " + key}
        ) as http:
            info = http.get("/v1/health").json()
            instances.add(info["instance"])
            assert info["dataset"] == example["dataset"] and not info["ai"] and not info["trading"]

            def events(at):
                response = http.get("/v1/detail/DEMO05", params={"at": at})
                assert response.status_code == 200
                rows = response.json()["events"]
                values = {r["eventId"]: r for r in rows}
                assert len(values) == len(rows)
                return values

            assert catalogue["eventId"] not in events("09:30:04")
            entry = events("09:30:05")[catalogue["eventId"]]
            assert entry["catalogue"] == {k: catalogue[k] for k in ("publishedDate", "received")}
            assert entry["time"] == catalogue["available"]
            assert "未取得原文" in entry["description"] and "body" not in entry
            assert correction["eventId"] not in events("11:12:07")
            revision = events("11:12:08")[correction["eventId"]]
            assert revision["time"] == "2026-12-29 11:12:08"
            assert revision["kind"] == "announcement"
            assert "2.22 亿元" in revision["description"] and "1.85 亿元" in revision["description"]
            results.append((entry, revision))
    assert len(instances) == 2 and results[0] == results[1]
