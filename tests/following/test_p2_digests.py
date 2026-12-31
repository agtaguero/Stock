"""Closed proof of report independence, consent continuity and single-use delivery."""

import json
import multiprocessing
from dataclasses import replace
from datetime import UTC, timedelta

import pytest

from services.following.p2_digests import DigestRelay, Identity, Period
from services.following.p2_queue import Message
from tests.performance.p2_digests import BEFORE, OUT, YES, digest_contender, enable, inspect, report
from tests.performance.p2_wire import dsn, round_trip

DAY = Period.FIRST
CLOSE = DAY.end
ORDER = Message.BUY_ORDER
TICK = timedelta(seconds=1)


def issuer(path, mode="brief", *, publish=True):
    with DigestRelay(path) as q:
        enable(q, mode)
        if publish:
            assert q.publish(ORDER, ORDER.start)


def test_no_double_counting_historical_text_reexecution_or_cross_channel_leak():
    recorded = report()
    assert recorded == json.loads(OUT.read_text())
    assert not recorded["externalRequests"] and not recorded["spentFen"]
    for p, (phone, unknown, email, attempts, fixes) in zip(
        Period, [(2, 1, 3, 4, 1), (2, 2, 3, 3, 1), (4, 3, 6, 7, 2)], strict=True
    ):
        record = recorded["periods"][p.value]
        assert record["label"] == p.title and record["cutoff"] == p.end.isoformat()
        mobile = record["phone"]
        assert mobile["notices"] == mobile["attempts"] == phone
        assert mobile["unknown"] == unknown and mobile["confirmed"] == phone - unknown
        assert mobile["corrections"] == 0
        assert mobile["body"] == "报告已生成，请在本机核对。仅供复盘。"
        for key in ("brief", "detail"):
            row = record[key]
            assert row["notices"] == row["confirmed"] == email
            assert row["attempts"] == attempts and row["corrections"] == fixes
            assert row["body"].count("更正") == (fixes if key == "detail" else 0)
            assert ("M9." in row["body"]) == (key == "detail" and p is not Period.SECOND)
            assert ("M10." in row["body"]) == (key == "detail" and p is not Period.FIRST)
            assert not any(
                s in row["body"] for s in ("个人", "订单号", "@", "http", "股", "元", "持仓")
            )
    assert [(r["shift"], r["daily"], r["weekly"]) for r in recorded["late"]] == [
        (-1, 1, 1),
        (0, 0, 1),
        (1, 0, 1),
    ]


def test_default_off_and_no_covering_a_period_enrolled_after_opening(tmp_path):
    with DigestRelay(tmp_path) as q:
        assert not q.configure_report("phone", "daily", "brief", BEFORE)
        q.follow("phone", True, BEFORE)
        q.follow("email", True, BEFORE)
        assert q.configure_report("phone", "daily", "brief", DAY.start)
        assert q.publish(ORDER, ORDER.start)
        assert not q.prepare(DAY, "phone", CLOSE)
        assert not q.prepare(DAY, "email", CLOSE, YES)
        assert not q.prepare(Period.WEEK, "phone", Period.WEEK.end)
        assert not q.issued()


@pytest.mark.parametrize(
    "args",
    [
        ("phone", "weekly", "detail"),
        ("other", "daily", "brief"),
        ("email", "weekly", True),
        ("email", "hourly", "brief"),
    ],
)
def test_no_unsupported_formats(tmp_path, args):
    with DigestRelay(tmp_path) as q, pytest.raises(ValueError):
        q.configure_report(*args, BEFORE)


@pytest.mark.parametrize("identity", [Identity.OTHER, Identity.ABSENT, True, "matched_fixture"])
def test_verified_fixture_at_both_boundaries_and_denial_invalidates_old_preview(tmp_path, identity):
    issuer(tmp_path, "detail")
    with DigestRelay(tmp_path) as q:
        assert not q.prepare(DAY, "email", CLOSE, identity)
        first = q.prepare(DAY, "email", CLOSE, YES)
        assert first
        assert not q.prepare(DAY, "email", CLOSE, identity)
        assert q.hand_report(first, CLOSE, YES) is None
        second = q.prepare(DAY, "email", CLOSE, YES)
        assert second and not q.hand_report(second, CLOSE, identity)
        assert not q.hand_report(second, CLOSE, YES)
        checked = q.prepare(DAY, "email", CLOSE, YES)
        assert checked
        item = q.hand_report(checked, CLOSE, YES)
        assert item and item.untouched == 1
        body = inspect(item)["body"]
        assert "未交接" in body and "内容隐藏" in body and "模拟买入" not in body


@pytest.mark.parametrize("reason", ["channel", "format", "roll", "off", "supersede", "expire"])
def test_recheck_after_queuing_changes_only_target(tmp_path, reason):
    issuer(tmp_path)
    with DigestRelay(tmp_path) as q:
        draft = q.prepare(DAY, "email", CLOSE)
        assert draft and q.issued() == 0
        if reason == "channel":
            q.follow("email", False, CLOSE)
            q.follow("email", True, CLOSE)
            assert q.configure_report("email", "daily", "brief", CLOSE)
        elif reason == "format":
            q.configure_report("email", "daily", "detail", CLOSE)
            q.configure_report("email", "daily", "brief", CLOSE)
        elif reason == "off":
            q.configure_report("email", "daily", "off", CLOSE)
        elif reason == "supersede":
            assert q.prepare(DAY, "email", CLOSE)
        delay = 86400 if reason == "roll" else 60 if reason == "expire" else 0
        at = CLOSE + delay * TICK
        assert q.hand_report(draft, at) is None
        assert not q.issued()
        phone = q.prepare(DAY, "phone", at)
        if reason == "roll":
            assert phone is None
        else:
            assert phone and q.hand_report(phone, at)
            assert q.issued() == 1


def test_cannot_redirect_or_reissue_or_move_delay_clock(tmp_path):
    issuer(tmp_path)
    with DigestRelay(tmp_path) as q:
        assert q.prepare(DAY, "phone", CLOSE - TICK) is None
        preview = q.prepare(DAY, "phone", CLOSE)
        assert preview
        assert not q.hand_report(replace(preview, channel="email"), CLOSE)
        assert not q.hand_report(replace(preview, mode="detail"), CLOSE)
        assert not q.hand_report(replace(preview, period=Period.SECOND), CLOSE)
        with DigestRelay(tmp_path) as other:
            assert not other.hand_report(preview, CLOSE)
        final = q.hand_report(preview, (CLOSE + 59 * TICK).astimezone(UTC))
        assert final and final.untouched == 1 and final.confirmed == 0
        assert not q.hand_report(preview, CLOSE + 59 * TICK)
        assert q.receipts(ORDER) == (None, None)
        assert q.issued() == 1 and not q.pending()
    with DigestRelay(tmp_path) as q:
        assert not q.prepare(DAY, "phone", CLOSE + 60 * TICK)
        with pytest.raises(ValueError):
            q.prepare(DAY, "phone", CLOSE)
        assert q.issued() == 1


def test_backup_has_no_approval_or_usable_drafts_and_keeps_original_history(tmp_path):
    issuer(tmp_path, "detail")
    restored = tmp_path / "other"
    restored.mkdir()
    with DigestRelay(tmp_path) as q:
        mobile = q.prepare(DAY, "phone", CLOSE)
        assert mobile and q.hand_report(mobile, CLOSE)
        letter = q.prepare(DAY, "email", CLOSE, YES)
        assert letter
        q.restore(restored)
        assert q.hand_report(letter, CLOSE, YES) and q.issued() == 2
    with DigestRelay(restored) as q:
        assert q.issued() == 1
        assert not q.prepare(DAY, "email", CLOSE, YES)
        assert not q.hand_report(letter, CLOSE, YES)
        q.follow("email", True, CLOSE + TICK)
        assert not q.prepare(DAY, "email", CLOSE + TICK, YES)
        assert q.configure_report("email", "daily", "detail", CLOSE + TICK)
        assert not q.prepare(DAY, "email", CLOSE + TICK, YES)
        assert q.issued() == 1


def test_no_messages_no_empty_publication(tmp_path):
    issuer(tmp_path, publish=False)
    with DigestRelay(tmp_path) as q:
        assert not q.prepare(DAY, "phone", CLOSE)
        assert not q.prepare(Period.WEEK, "email", Period.WEEK.end)
        assert not q.issued()


@pytest.mark.parametrize("arrival", [-1, 0, 1])
def test_late_acceptance_is_not_promoted_to_an_earlier_success(tmp_path, arrival):
    issuer(tmp_path)
    with DigestRelay(tmp_path) as q:
        ticket = q.handoff(ORDER, "email", ORDER.start)
        assert ticket
        assert q.observe(round_trip(ticket), CLOSE + arrival * TICK)
        at = CLOSE + 2 * TICK
        draft = q.prepare(DAY, "email", at)
        assert draft
        result = q.hand_report(draft, at)
        assert (
            result and result.accepted == int(arrival < 0) and result.unknown == int(arrival >= 0)
        )
        assert not result.confirmed
        assert q.receive(ticket, dsn(ticket, ORDER.start + 40 * TICK), at + TICK)
        week = q.prepare(Period.WEEK, "email", Period.WEEK.end)
        assert week and q.hand_report(week, Period.WEEK.end).confirmed == 1
        assert not result.confirmed


def test_explicit_failure_stays_distinct_from_missing_proof(tmp_path):
    issuer(tmp_path)
    with DigestRelay(tmp_path) as q:
        ticket = q.handoff(ORDER, "email", ORDER.start)
        assert ticket and q.observe(round_trip(ticket, "temporary"), ORDER.start + TICK)
        draft = q.prepare(DAY, "email", CLOSE)
        assert draft
        item = q.hand_report(draft, CLOSE)
        assert item and item.failed == item.attempts == item.notices == 1 and item.unknown == 0


def test_two_processes_then_loss_of_the_winner_after_commit_never_duplicates(tmp_path):
    issuer(tmp_path)
    context = multiprocessing.get_context("spawn")
    sync = context.Barrier(2)
    children = [context.Process(target=digest_contender, args=(tmp_path, sync)) for _ in range(2)]
    try:
        for child in children:
            child.start()
        for child in children:
            child.join(30)
        assert {child.exitcode for child in children} == {63, 64}
    finally:
        for child in children:
            if child.is_alive():
                child.terminate()
                child.join(10)
    with DigestRelay(tmp_path) as q:
        assert not q.prepare(DAY, "email", CLOSE)
        assert q.issued() == 1
        assert q.receipts(ORDER) == (None, None)
