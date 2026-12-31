"""Current-only preview semantics. No network provider or personal recipient."""

import json
from contextlib import closing

import pytest
from pydantic import ValidationError

from packages.contracts.pilot import PilotMailbox
from services.following.inbox import Inbox
from services.following.journal import Pilot
from services.following.mailboxes import current_mailboxes
from services.foundation.backup import backup, restore
from services.foundation.storage import Store
from tests.following.test_inbox import follow, intent, send


@pytest.fixture
def pilot(tmp_path):
    with closing(Store(tmp_path, [])) as store:
        yield Pilot(store)


def test_only_the_latest_authorized_revision_has_text(pilot):
    assert [m.state for m in pilot.read().mailboxes] == ["inactive", "inactive"]
    follow(pilot, "email", team="A")
    follow(pilot, "phone", action="retain")
    a, b = pilot.read().mailboxes
    assert a.mode == "risk-only" and b.mode == "off"
    follow(pilot, "phone", "email")
    assert [m.state for m in pilot.read().mailboxes] == ["idle", "idle"]
    start = send(pilot, "start")
    assert all(m.state == "queued" and not m.preview for m in start.mailboxes)
    send(pilot, "accept", channel="email")
    received = send(pilot, "confirm", channel="phone")
    phone, email = received.mailboxes
    assert phone.preview and phone.preview.eventId == "B1-O1"
    assert "尚未成交" in phone.preview.body and "09:55" in phone.preview.body
    assert email.state == "accepted" and email.preview is None
    assert not pilot.read(received.revision).mailboxes
    failed = send(pilot, "unknown", channel="email")
    assert failed.mailboxes[1].state == "unknown" and failed.mailboxes[1].preview is None
    ended = send(pilot, "settle")
    assert ended.follow.firstConfirmedAt == "09:30:10"
    for box in ended.mailboxes:
        assert box.preview and box.preview.eventId == "B1-C1"
        assert "撤销余量" in box.preview.subject and "两笔" in box.preview.body
        assert "委托生效" not in box.preview.subject
    follow(pilot, "phone", action="unsubscribe")
    a, b = send(pilot, "correct").mailboxes
    assert a.mode == "risk-only" and not a.preview
    assert b.preview.original == "B1-C1" and b.preview.eventId == "B1-C1-R2"
    assert b.preview.confirmedAt == "09:56:40" and "无法证明已读" in b.preview.body
    follow(pilot, "phone")
    first, second = pilot.read().mailboxes
    assert first.state == "next" and first.preview is None and second == b
    again = send(pilot, "play")
    assert all(box.preview.eventId == "B2-C1" for box in again.mailboxes)
    final = send(pilot, "correct")
    for box in final.mailboxes:
        assert box.preview.original == "B2-C1" and "B2-C1" in box.preview.body
        assert "B1-C1" not in box.preview.body
    assert all(box.preview is None for box in send(pilot, "stop_all").mailboxes)


def test_expiry_correction_after_retries_keeps_the_correct_parent_and_offset(pilot):
    follow(pilot, "email")
    send(pilot, "start")
    for _ in range(2):
        denied = send(pilot, "fail", channel="email")
        assert denied.mailboxes[1].state == "failed" and not denied.mailboxes[1].preview
        queued = send(pilot, "retry", channel="email")
        assert queued.mailboxes[1].state == "queued" and not queued.mailboxes[1].preview
    command = intent(pilot, "confirm", channel="email")
    result = pilot.apply(command)
    assert result.mailboxes[1].preview.confirmedAt == "09:32:40" == result.follow.firstConfirmedAt
    assert pilot.apply(command).mailboxes == result.mailboxes
    expired = send(pilot, "expire")
    assert "未成交" in expired.mailboxes[1].preview.body
    correction = send(pilot, "correct")
    assert correction.mailboxes[1].preview.original == "B1-X1"
    assert "B1-X1" in correction.mailboxes[1].preview.body
    assert correction.follow.delay == result.follow.delay
    assert not correction.follow.externalSends
    assert pilot.read().revision == correction.revision


def test_restore_hides_previews_but_keeps_historical_delivery_evidence(tmp_path):
    source, saved, target = (tmp_path / n for n in ("source", "archive", "copy"))
    with closing(Store(source, [])) as store:
        pilot = Pilot(store)
        follow(pilot, "phone", "email")
        old = send(pilot, "play")
        assert all(m.preview for m in old.mailboxes)
        assert backup(source, saved)["schema"] == 5
        with store.engine.connect() as db:
            raw = db.exec_driver_sql("SELECT inbox,receipt FROM pilot_journal").all()
            assert all("mailboxes" not in i + r and "观潮 · B 队模拟" not in i + r for i, r in raw)
    restore(saved, target)
    with closing(Store(target, [])) as store:
        pilot = Pilot(store)
        past = pilot.read(old.revision)
        assert not past.mailboxes and past.follow.delay == old.follow.delay
        assert all(m.mode == "off" and m.preview is None for m in pilot.read().mailboxes)
        follow(pilot, "phone")
        assert pilot.read().mailboxes[0].state == "next"
        assert send(pilot, "play").mailboxes[0].preview.eventId == "B2-C1"


@pytest.mark.parametrize(
    "fault",
    [
        "version",
        "id",
        "time",
        "parent",
        "subject",
        "amount",
        "cohort",
        "subscription",
        "duplicate",
        "inbox",
        "strategy",
        "event_order",
    ],
)
def test_preview_rejects_mixed_receipts_without_affecting_stored_follow(pilot, fault):
    follow(pilot, "phone", "email")
    send(pilot, "play")
    state = send(pilot, "correct")
    with pilot.store.engine.connect() as db:
        data = db.exec_driver_sql(
            "SELECT inbox FROM pilot_journal ORDER BY revision DESC LIMIT 1"
        ).scalar_one()
    obj = Inbox.model_validate_json(data)
    report = state.follow.model_copy(deep=True)
    for timeline in [obj.timeline, report.timeline]:
        latest = timeline[-1]
        phone = latest.deliveries[0]
        if fault == "version":
            phone.version += 1
        elif fault == "id":
            phone.eventId = "B1-C1"
        elif fault == "time":
            phone.confirmedAt = "09:56:40"
        elif fault == "parent":
            timeline[-2].deliveries[0].state = "revoked"
        elif fault == "subject":
            latest.title = "PRIVATE"
        elif fault == "amount":
            latest.filledShares += 1
        elif fault == "duplicate":
            latest.deliveries.append(phone)
        elif fault == "event_order":
            timeline.reverse()
        phone.detail = "user@email.invalid"
    if fault == "cohort":
        obj.audience["phone"] += 10
    elif fault == "subscription":
        report.subscriptions[0].retained = True
    elif fault == "inbox":
        obj.timeline[-1].deliveries[0].state = "unknown"
    elif fault == "strategy":
        report.strategy = "PRIVATE"
    boxes = current_mailboxes(obj, report)
    assert not boxes[0].preview
    assert "PRIVATE" not in str(boxes) and "user@email" not in str(boxes)
    if fault not in ("subject", "amount", "event_order", "strategy"):
        assert boxes[1].preview is not None
    assert pilot.read() == state


def test_no_free_form_delivery_text_or_sensitive_fields_cross_the_boundary(pilot):
    follow(pilot, "phone", "email")
    send(pilot, "play")
    state = send(pilot, "correct")
    with pilot.store.engine.connect() as db:
        record = db.exec_driver_sql(
            "SELECT inbox FROM pilot_journal ORDER BY revision DESC LIMIT 1"
        ).scalar_one()
    obj = Inbox.model_validate_json(record)
    for timeline in (obj.timeline, state.follow.timeline):
        for delivery in timeline[-1].deliveries:
            delivery.detail = "PRIVATE\nhttps://private.invalid/ secret@email.invalid"
    cards = current_mailboxes(obj, state.follow)
    assert cards == state.mailboxes
    for card in cards:
        assert card.preview and "模拟" in card.preview.subject
        assert len(card.preview.body) <= (70 if card.channel == "phone" else 260)
        raw = json.dumps(card.model_dump(), ensure_ascii=False)
        for token in (
            "PRIVATE",
            "http",
            "@",
            "1,400",
            "20.44",
            "700 股",
            "持仓",
            state.database,
            state.scope,
        ):
            assert token not in raw
        for change in (
            {"state": "unknown"},
            {"mode": "risk-only"},
            {"preview": None},
            {"recipient": "private"},
        ):
            with pytest.raises(ValidationError):
                PilotMailbox.model_validate({**card.model_dump(), **change})
