"""M01 clock, scope and replay checks. No process or transport is started."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import fields, replace

import pytest

from services.market.p2_collection import Collector, Delivery, Feed

BASE = Feed(
    "demo", "permit-1", "snapshot", "XSHE/stock/990009@2026-12-29", frozenset(("p", "s")), False
)


def test_six_subscriptions_one_reservation_and_one_fanout_on_racing_dispatch():
    lab = Collector()
    subscribers = [lab.open(BASE) for _ in range(6)]
    for member in subscribers:
        lab.subscribe(member, BASE)
        lab.subscribe(member, replace(BASE, fields=frozenset(("s", "p"))))
    lease = lab.acquire()
    with ThreadPoolExecutor(max_workers=3) as workers:
        batches = tuple(workers.map(lab.dispatch, [lease] * 6))
        (request,) = (row for batch in batches for row in batch)
        assert sum(workers.map(lab.publish, [lease] * 6, [request] * 6)) == 1
    assert all(member.history == (request.reply,) for member in subscribers)
    assert [field.name for field in fields(Delivery)] == ["feed", "cycle", "price_fen"]
    for window in subscribers[:2]:
        lab.close(window)
    lab.advance(5)
    (second,) = lab.dispatch(lease)
    assert lab.publish(lease, second)
    assert [len(member.history) for member in subscribers] == [1, 1, 2, 2, 2, 2]


def test_close_in_flight_and_new_subscription_never_reuse_an_old_reply():
    lab = Collector()
    lease = lab.acquire()
    old = lab.open(BASE)
    lab.subscribe(old, BASE)
    (in_flight,) = lab.dispatch(lease)
    lab.close(old)
    lab.close(old)
    with pytest.raises(PermissionError):
        lab.subscribe(old, BASE)
    joined = lab.open(BASE)
    lab.subscribe(joined, BASE)
    assert not lab.publish(lease, in_flight)
    assert not lab.dispatch(lease)
    assert old.history == joined.history == ()
    lab.advance(5)
    (next_reply,) = lab.dispatch(lease)
    assert lab.publish(lease, next_reply)
    assert joined.history == (next_reply.reply,) and not old.history
    lab.close(joined)
    lab.advance(5)
    assert not lab.dispatch(lease)


def test_takeover_expiry_and_late_replies_are_fenced_without_repolling():
    lab = Collector()
    viewer = lab.open(BASE)
    lab.subscribe(viewer, BASE)
    old = lab.acquire()
    (request,) = lab.dispatch(old)
    with pytest.raises(PermissionError):
        lab.acquire()
    with pytest.raises(PermissionError):
        lab.acquire(takeover=replace(old))
    current = lab.acquire(takeover=old)
    assert current.generation > old.generation
    assert not lab.publish(old, request)
    assert not lab.publish(current, request)
    assert not lab.dispatch(current)
    with pytest.raises(PermissionError):
        lab.dispatch(old)
    lab.advance(5)
    (late,) = lab.dispatch(current)
    lab.advance(5)
    (pending,) = lab.dispatch(current)
    assert not lab.publish(current, late)
    assert not lab.publish(replace(current), pending)
    assert not lab.publish(current, replace(pending))
    lab.advance(2)
    assert not lab.publish(current, pending)
    with pytest.raises(PermissionError):
        lab.dispatch(current)
    third = lab.acquire()
    assert not lab.dispatch(third)
    assert not viewer.history
    lab.advance(3)
    (fresh,) = lab.dispatch(third)
    assert fresh.reply.cycle == 3 and lab.publish(third, fresh)
    assert viewer.history == (fresh.reply,)
    with pytest.raises(ValueError):
        lab.advance(-1)


def test_same_private_feed_is_scoped_by_recipient_even_on_the_same_licence():
    lab = Collector()
    private = replace(BASE, private=True)
    first, second, other = lab.open(private), lab.open(private), lab.open(BASE)
    lab.subscribe(first, private)
    lab.subscribe(second, private)
    lab.subscribe(other, BASE)
    with pytest.raises(PermissionError):
        lab.subscribe(other, private)
    lease = lab.acquire()
    a, b, common = lab.dispatch(lease)
    assert lab.publish(lease, a)
    assert first.history == (a.reply,) and not second.history and not other.history
    assert lab.publish(lease, b)
    assert second.history == (b.reply,) and not other.history
    assert lab.publish(lease, common)
    assert other.history == (common.reply,)
    assert len(first.history) == len(second.history) == 1


def test_exact_scope_match_required_and_blank_grants_rejected():
    lab = Collector()
    feeds = (
        BASE,
        replace(BASE, upstream="other"),
        replace(BASE, permit="permit-2"),
        replace(BASE, product="book"),
        replace(BASE, fields=frozenset(("p",))),
        replace(BASE, instrument_id=BASE.instrument_id.replace("XSHE", "XSHG")),
    )
    members = [lab.open(feed) for feed in feeds]
    for member, feed in zip(members, feeds, strict=True):
        lab.subscribe(member, feed)
    with pytest.raises(PermissionError):
        lab.subscribe(members[0], feeds[2])
    lease = lab.acquire()
    requests = lab.dispatch(lease)
    assert len(requests) == len(feeds)
    for request in reversed(requests):
        assert lab.publish(lease, request)
    assert [member.history[0].feed for member in members] == list(feeds)
    assert all(len(member.history) == 1 for member in members)
    with pytest.raises(ValueError):
        replace(BASE, permit=" ")
    with pytest.raises(ValueError):
        replace(BASE, fields=frozenset())
