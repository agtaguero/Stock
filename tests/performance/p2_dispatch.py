"""Recover a lost local receipt from two competing processes. No external transport."""

import multiprocessing
import os
from datetime import datetime, timedelta
from pathlib import Path

from services.following.p2_queue import Handoff, Message, Queue, Watch, WatchQueue


def claim_watch(path: Path, barrier) -> None:
    """Compete for a single TEST19 risk reminder, then lose the in-memory reply."""
    with WatchQueue(path) as q:
        barrier.wait(timeout=15)
        sent = q.handoff(Watch.RISK, "phone", Watch.RISK.start)
        os._exit(71 if sent else 72)


def _claim(path: Path, at: datetime, ready) -> None:
    with Queue(path) as q:
        ready.wait(timeout=15)
        sent = q.handoff(Message.BUY_ORDER, "phone", at)
        # The winner exits immediately after COMMIT. No in-process completion callback.
        os._exit(73 if sent else 74)


def interrupt(path: Path, at: datetime) -> None:
    ctx = multiprocessing.get_context("spawn")
    ready = ctx.Barrier(2)
    contenders = [ctx.Process(target=_claim, args=(path, at, ready)) for _ in range(2)]
    try:
        for child in contenders:
            child.start()
        for child in contenders:
            child.join(25)
        if {child.exitcode for child in contenders} != {73, 74}:
            raise RuntimeError("两次请求没有恰好提交一条测试尝试")
    finally:
        for child in contenders:
            if child.is_alive():
                child.terminate()
                child.join(5)


def _required(ticket: Handoff | None) -> Handoff:
    if not ticket:
        raise RuntimeError("缺少预期的测试回执")
    return ticket


def deliver(path: Path, order: Message, *, crash: bool) -> None:
    """Only these two explicitly subscribed, independently timed synthetic orders."""
    if order not in (Message.BUY_ORDER, Message.SELL_ORDER):
        raise ValueError("只接受两笔模拟委托")
    buying = order is Message.BUY_ORDER

    def at(s: int) -> datetime:
        return order.start + timedelta(seconds=s)

    with Queue(path) as q:
        if not q.publish(order, at(0)):
            raise RuntimeError("演练库应从空白开始")
    if buying and crash:
        interrupt(path, at(1))
    else:
        with Queue(path) as q:
            _required(q.handoff(order, "phone", at(1)))
    with Queue(path) as q:
        (phone,) = q.pending()
        if q.handoff(order, "phone", at(2)) or q.handoff(order, "phone", at(2), retry_of=phone):
            raise RuntimeError("手机待核时发生了重发")
        email = _required(q.handoff(order, "email", at(2)))
        if buying:
            q.record(phone, "accepted", at(3))
            q.record(email, "failed", at(3))
            email = _required(q.handoff(order, "email", at(4), retry_of=email))
            q.record(phone, "confirmed", at(10), delivered=at(10))
        q.record(email, "accepted", at(11))
        q.record(email, "confirmed", at(40), delivered=at(40))
        # Replayed provider acknowledgement cannot create another event or shift its origin.
        if q.record(email, "confirmed", at(41), delivered=at(40)) or q.publish(order, at(42)):
            raise RuntimeError("重复回执改变了投递结果")


def finish(path: Path, order: Message) -> None:
    end = Message(f"{order.plan}.2")
    change = Message(f"{order.plan}.3")
    with Queue(path) as q:
        q.publish(end, end.start)
        if q.handoff(order, "phone", end.start):
            raise RuntimeError("终止后仍能申请原始投递")
        phone = _required(q.handoff(end, "phone", end.start))
        email = _required(q.handoff(end, "email", end.start))
        q.record(phone, "failed", end.start + timedelta(seconds=4))
        t = end.start + timedelta(seconds=40)
        q.record(email, "confirmed", t, delivered=t)
    with Queue(path) as q:
        q.publish(change, change.start)
        if q.handoff(end, "phone", change.start, retry_of=phone) or q.handoff(
            change, "phone", change.start
        ):
            raise RuntimeError("更正越过了原渠道限制")
        corrected = _required(q.handoff(change, "email", change.start))
        t = change.start + timedelta(seconds=20)
        q.record(corrected, "confirmed", t, delivered=t)
