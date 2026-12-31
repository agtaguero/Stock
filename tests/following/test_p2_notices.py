"""The two previews use local, fixed text only. Receipts stay tied to one revision."""

import json

import pytest

from packages.contracts.pilot import PilotChannel, PilotDelivery
from services.following import fixtures
from services.following.p2_notices import preview
from tests.performance.p2_notices import exercise


@pytest.fixture(scope="module")
def cases():
    result = exercise()
    assert result["externalSends"] == result["spentFen"] == result["orders"] == 0
    assert len(result["cases"]) == 9
    return {c["id"]: c for c in result["cases"]}


def test_first_confirmed_original_only_and_the_email_cutoff(cases):
    both = cases["both"]
    mail = cases["emailOnly"]
    assert both["first"] == "09:30:10"
    assert [r["askFen"] for r in both["delay"]] == [2040, 2045, 2036, 2048, None]
    assert mail["first"] == "09:30:40"
    assert mail["phone"]["state"] == "未订阅"
    assert mail["phone"]["attempts"] == 0
    assert [r["askFen"] for r in mail["delay"]] == [2040, 2036, 2048, None, None]
    assert mail["delay"][3]["status"] == "无合格报价"
    assert mail["delay"][4]["status"] == "计划已失效"
    assert mail["delay"][1]["differenceFen"] == -4
    assert "尚未成交" in mail["email"]["body"]
    assert "已撤销余量" in both["phone"]["subject"]
    assert "700 股" in both["summary"] and "20.44" in both["summary"]


def test_delivery_counts_exclude_updates_and_unconfirmed_messages(cases):
    retry = cases["retry"]
    assert retry["phone"]["attempts"] == 1 and retry["email"]["attempts"] == 2
    assert retry["email"]["confirmedAt"] == "09:31:40"
    assert retry["delay"] == cases["both"]["delay"]
    assert cases["unknown"]["phone"]["state"] == "结果未知"
    assert cases["unknown"]["email"]["state"] == "服务商受理"
    assert cases["revoked"]["phone"]["attempts"] == 3
    assert cases["revoked"]["email"]["state"] == "已撤权"
    assert cases["revoked"]["email"]["attempts"] == 0
    for name in ("unknown", "expired", "revoked", "offline", "restored"):
        case = cases[name]
        assert case["first"] is None
        assert case["delay"][0]["askFen"] == 2040
        for r in case["delay"][1:]:
            assert r["status"] == "送达未证实"
            assert r["start"] is r["visible"] is r["askFen"] is r["differenceFen"] is None
        for ch in ("phone", "email"):
            assert case[ch]["confirmedAt"] is None
            if name in ("unknown", "revoked", "restored"):
                assert case[ch]["subject"] is case[ch]["body"] is None


def test_terminal_receipts_do_not_overwrite_the_order_or_reactivate_a_channel(cases):
    correction = cases["corrected"]
    assert correction["email"]["confirmedAt"] == "09:30:40"
    assert correction["email"]["body"] is None
    assert "B1-C1" in correction["phone"]["body"]
    assert "更正" in correction["phone"]["subject"]
    assert correction["summary"] == cases["both"]["summary"]
    assert correction["delay"] == cases["both"]["delay"]
    for ch in ("phone", "email"):
        assert cases["offline"][ch]["state"] == "已取代"
        assert "已撤销余量" in cases["offline"][ch]["subject"]
        assert cases["expired"][ch]["state"] == "已过期"
        assert "过期" in cases["expired"][ch]["subject"]
        assert cases["restored"][ch]["state"] == "已停发"


def test_no_local_ids_or_private_payload_in_preview(cases):
    raw = json.dumps(cases, ensure_ascii=False)
    for word in ("operation", "database", "scope", "token", "http:", "https:", "@", "file:"):
        assert word not in raw
    for case in cases.values():
        for ch in ("phone", "email"):
            msg = case[ch]
            assert (msg["body"] is None) == (msg["subject"] is None)
            assert 1 <= len(msg["trace"]) <= 6
            if msg["body"] is None:
                continue
            text = msg["subject"] + msg["body"]
            assert all(x in text for x in ("模拟", "TEST19", "B-TEST / 1.0", "上海"))
            assert len(msg["subject"]) <= 40
            assert len(msg["body"]) <= (70 if ch == "phone" else 260)
            for word in ("1,400", "20.44", "700 股", "持仓", "现金", "实际收益"):
                assert word not in text


def _item(event, when, channel: PilotChannel = "phone"):
    event.deliveries.append(
        PilotDelivery(
            channel=channel,
            eventId=event.id,
            version=event.version,
            state="confirmed",
            attempts=1,
            confirmedAt=when,
            detail="不应出现在预览",
            actions=[],
        )
    )
    return event


@pytest.mark.parametrize(
    "fault",
    ["wrong", "tamper", "missing", "unknown", "duplicate", "attempt", "id", "time", "version"],
)
def test_invalid_receipts_and_free_text_cannot_enter_previews(fault):
    order = _item(fixtures.opened(1)[-1], "09:30:10")
    receipt = order.deliveries[0]
    assert "不应出现在预览" not in preview(order, "phone").body
    if fault == "wrong":
        order = _item(fixtures.opened(2)[-1], "09:30:10")
    elif fault == "tamper":
        order.title = "别的计划"
    elif fault == "missing":
        order.deliveries.clear()
    elif fault == "unknown":
        receipt.state = "unknown"
    elif fault == "duplicate":
        order.deliveries.append(receipt)
    elif fault == "attempt":
        receipt.attempts = 2
    elif fault == "id":
        receipt.eventId = "B1-P1"
    elif fault == "time":
        receipt.confirmedAt = "09:30:10\n任意文字"
    else:
        receipt.version += 1
    with pytest.raises(ValueError):
        preview(order, "phone")


def test_only_merged_fills_and_an_acknowledged_parent_can_be_previewed():
    a, b, cancel = fixtures.finished(1, expire=False)
    _item(a, "09:46:10")
    _item(b, "09:46:13")
    with pytest.raises(ValueError):
        preview(a, "phone")
    assert "两次成交" in preview(b, "phone").body
    _item(cancel, "09:55:40", "email")
    update = _item(fixtures.correction(cancel), "09:56:10")
    for prior in (None, b, cancel):
        with pytest.raises(ValueError):
            preview(update, "phone", parent=prior)
    _item(cancel, "09:55:10")
    assert "B1-C1" in preview(update, "phone", parent=cancel).body
    with pytest.raises(ValueError):
        preview(cancel, "phone", parent=cancel)
