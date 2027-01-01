"""Rebuild B-BG/1 from closed catalogs, one fresh journal per path."""

import argparse
import json
import os
from contextlib import contextmanager
from datetime import datetime, timedelta
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_background import Background, Permit, Stopped
from services.following.p2_digests import Mode, Period
from services.following.p2_queue import CHANNELS, Channel, Message

from .p2_digests import BEFORE, YES, enable
from .p2_transport import history, required, verify
from .p2_wire import dsn, phone_proof, round_trip

TICK = timedelta(seconds=1)
NETWORKS = ("ready", "offline", "pending", "resynced")
ORDERS = (Message.BUY_ORDER, Message.SELL_ORDER)
STEPS = (1499, 1500, 1559, 1560, 5159, 5160)
REPORTS: tuple[tuple[Channel, Mode], ...] = (
    ("phone", "brief"),
    ("email", "brief"),
    ("email", "detail"),
)
OUTPUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/background.json"


def start(q: Background, at: datetime, phone: Permit, email: Permit) -> None:
    q.begin(at)
    q.window(True, at)
    for channel, mode in zip(CHANNELS, (phone, email), strict=True):
        q.follow(channel, True, at)
        if mode is not Permit.OFF:
            verify(q.permit(channel, mode, at))
    q.link(True, at)


def for_plan(q: Background, order: Message) -> list[dict]:
    return [
        dict(message=r.message.value, delay=r.delay, expired=r.expired_when_seen, old=r.superseded)
        for r in q.journal()
        if r.message.plan == order.plan
    ]


def ordinary(order: Message, phone: Permit, email: Permit, visible: bool, link: str) -> dict:
    t = order.start
    with TemporaryDirectory() as folder, Background(Path(folder)) as q:
        start(q, t - TICK, phone, email)
        verify(q.reconcile(t))
        q.window(visible, t + TICK)
        if link != "ready":
            q.link(False, t + 2 * TICK)
            verify(not q.reconcile(t + 3 * TICK))
        if link in ("pending", "resynced"):
            q.link(True, t + 4 * TICK)
            q.sync(t + 5 * TICK)  # Advancing the clock alone cannot restore authority.
        if link == "resynced":
            verify(q.reconcile(t + 6 * TICK))
        at = t + 10 * TICK
        sent = [q.handoff(order, c, at) is not None for c in CHANNELS]
        for channel in CHANNELS:
            verify(q.handoff(order, channel, at) is None)
        verify(len(q.pending()) == sum(sent))
        return dict(
            plan=order.plan,
            phone=phone.value,
            email=email.value,
            visible=visible,
            link=link,
            sent=sent,
        )


def late(order: Message, delay: int) -> dict:
    t = order.start
    with TemporaryDirectory() as folder, Background(Path(folder)) as q:
        start(q, t - TICK, Permit.CONTINUE, Permit.CONTINUE)
        q.window(False, t)
        q.link(False, t)
        at = t + delay * TICK
        verify(not q.reconcile(at))
        q.link(True, at)
        verify(not any(q.handoff(m, "email", at) for m in Message))
        verify(q.reconcile(at))
        verify(q.reconcile(at))
        handed = [[m.value, c] for m in Message for c in CHANNELS if q.handoff(m, c, at)]
        return dict(plan=order.plan, delay=delay, journal=for_plan(q, order), handed=handed)


def correction(order: Message) -> dict:
    close, changed = Message(order.plan + ".2"), Message(order.plan + ".3")
    t = close.start
    with TemporaryDirectory() as folder, Background(Path(folder)) as q:
        start(q, order.start - TICK, Permit.CONTINUE, Permit.CONTINUE)
        q.window(False, order.start)
        verify(q.reconcile(t))
        phone, email = (required(q.handoff(close, c, t)) for c in CHANNELS)
        for ticket in (phone, email):
            verify(q.observe(round_trip(ticket), t + TICK))
        verify(q.receive(phone, phone_proof(phone, t + 10 * TICK), t + 12 * TICK))
        q.link(False, t + 15 * TICK)
        q.link(True, t + 60 * TICK)
        verify(q.reconcile(t + 60 * TICK))
        handed = [c for c in CHANNELS if q.handoff(changed, c, t + 60 * TICK)]
        initial = history(q, close)
        verify(q.receive(email, dsn(email, t + 40 * TICK), t + 61 * TICK))
        verify(q.reconcile(t + 62 * TICK))
        verify(not any(q.handoff(changed, c, t + 62 * TICK) for c in CHANNELS))
        return dict(plan=order.plan, handed=handed, before=initial, after=history(q, close))


def subscriber(
    q: Background, channel: Channel, mode: Mode, period: Period, grant: Permit, visible: bool
) -> datetime:
    q.begin(BEFORE)
    q.window(True, BEFORE)
    enable(q, mode)
    q.link(True, BEFORE)
    for order in ORDERS:
        if period.start <= order.start < period.end:
            verify(q.reconcile(order.start))
    at = period.end
    if grant is not Permit.OFF:
        verify(q.permit(channel, grant, at - TICK))
    q.window(visible, at - TICK)
    verify(q.reconcile(at))
    return at


def report_path(period: Period, channel: Channel, mode: Mode, grant: Permit, visible: bool) -> dict:
    with TemporaryDirectory() as folder, Background(Path(folder)) as q:
        at = subscriber(q, channel, mode, period, grant, visible)
        review = q.prepare(period, channel, at, YES)
        sent = q.hand_report(review, at + TICK, YES) if review else None
        if review:
            verify(not q.hand_report(review, at + TICK, YES))
        verify(q.issued() == int(sent is not None))
        return dict(
            period=period.value,
            channel=channel,
            mode=mode,
            permit=grant.value,
            visible=visible,
            prepared=bool(review),
            handed=bool(sent),
        )


def crash(path: Path, channel: Channel, point: int) -> None:
    """Crash just before or just after the four commits. No context cleanup on exit."""

    class Interrupted(Background):
        mark = -1

        @contextmanager
        def _at(self, at: datetime):
            with super()._at(at) as db:
                yield db
                if self.mark == point:
                    verify(db.in_transaction)
                    os._exit(70 + point)
            if self.mark >= 0 and self.mark + 1 == point:
                verify(not self._db.in_transaction)
                os._exit(70 + point)

    q = Interrupted(path)
    t = ORDERS[0].start
    start(q, t - TICK, Permit.CONTINUE, Permit.CONTINUE)
    q.window(False, t - TICK)

    q.mark = 0
    verify(q.reconcile(t))
    q.mark = 2
    ticket = required(q.handoff(ORDERS[0], channel, t + TICK))
    reply = round_trip(ticket)
    q.mark = 4
    verify(q.observe(reply, t + 2 * TICK))
    evidence = (phone_proof if channel == "phone" else dsn)(ticket, t + 3 * TICK)
    q.mark = 6
    verify(q.receive(ticket, evidence, t + 4 * TICK))
    raise ValueError("没有指定退出点")


def contend(path: Path, channel: Channel, barrier) -> None:
    t = ORDERS[0].start
    with Background(path) as q:
        barrier.wait(timeout=15)
        q.begin(t)
        barrier.wait(timeout=15)
        try:
            q.window(True, t)
            verify(q.permit(channel, Permit.CONTINUE, t))
            q.link(True, t)
            verify(q.reconcile(t))
            required(q.handoff(ORDERS[0], channel, t))
        except Stopped:
            os._exit(80)
        os._exit(81)


def report() -> dict:
    visibility = (True, False)
    return dict(
        version="B-BG/1",
        attempts=[
            ordinary(*args) for args in product(ORDERS, Permit, Permit, visibility, NETWORKS)
        ],
        reconnect=[late(m, delta) for m in ORDERS for delta in STEPS],
        corrections=[correction(m) for m in ORDERS],
        reports=[
            report_path(p, c, m, g, v)
            for p, (c, m), g, v in product(Period, REPORTS, Permit, visibility)
        ],
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    data = report()
    body = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    if args.write:
        OUTPUT.write_bytes(body)
    if OUTPUT.read_bytes() != body:
        raise ValueError("关窗演练记录发生变化")
    print(
        len(data["attempts"]),
        "paths,",
        sum(sum(a["sent"]) for a in data["attempts"]),
        "notice handoffs,",
        sum(a["handed"] for a in data["reports"]),
        "report handoffs",
    )


if __name__ == "__main__":
    main()
