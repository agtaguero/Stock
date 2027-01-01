"""B-TEST/1.0 over anonymous local HTTP/SMTP peers, with an independent time oracle."""

import argparse
import json
from collections import Counter
from dataclasses import asdict
from datetime import timedelta
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal

from services.following.p2_background import Permit
from services.following.p2_order_events import ZERO, Update
from services.following.p2_order_relay import PlanRelay, RejectedRelay
from services.following.p2_queue import CHANNELS, Channel, Handoff
from tests.performance.p2_wire import Behavior, dsn, phone_proof, round_trip

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/order-notices.json"
AT = (-60, -1, 0, 959, 960, 962, 963, 1499, 1500, 1559, 1560, 5160)
MODES = (Permit.OFF, Permit.WINDOW, Permit.CONTINUE)
type Case = Literal["both", "retry", "lost", "late", "refused"]
CASES: tuple[Case, ...] = ("both", "retry", "lost", "late", "refused")
type Stamp = int | None
OBSERVED = (74, 75, 76, 100, 1499, 1500, None)
PHONES = (10, *OBSERVED)
MAIL = (40, *OBSERVED)
PAIRS: tuple[Channel | None, ...] = ("phone", "email", None)


def at(n: int):
    return ZERO + timedelta(seconds=n)


def setup(run: PlanRelay, phone: Permit = Permit.CONTINUE, email: Permit = Permit.CONTINUE):
    run.begin(at(-100))
    run.window(True, at(-99))
    for channel, mode in zip(CHANNELS, (phone, email), strict=True):
        if mode is Permit.OFF:
            continue
        run.follow(channel, True, at(-90))
        if not run.permit(channel, mode, at(-90)):
            raise ValueError("未能测试所选渠道")
    run.window(False, at(-80))


def online(run: PlanRelay, n: int):
    run.link(True, at(n))
    if not run.reconcile(at(n)):
        raise ValueError("模拟离线")


def send(
    run: PlanRelay,
    message: Update,
    ch: Channel,
    n: int,
    behavior: Behavior = "accept",
    retry: Handoff | None = None,
) -> Handoff:
    ticket = run.handoff(message, ch, at(n), retry_of=retry)
    if ticket is None:
        raise ValueError((message, ch, n))
    reply = round_trip(ticket, behavior, sent=at(n))
    expected = (
        "unknown"
        if behavior == "disconnect"
        else "failed"
        if behavior == "temporary"
        else "accepted"
    )
    if (
        reply.state != expected
        or run.observe(reply, at(n)) != (expected != "unknown")
        or run.observe(reply, at(n))
    ):
        raise ValueError("服务受理状态或去重异常")
    if run.handoff(message, ch, at(n)):
        raise ValueError("无依据重发")
    return ticket


def prove(run: PlanRelay, t: Handoff, delivered: int, known: int):
    raw = phone_proof(t, at(delivered)) if t.channel == "phone" else dsn(t, at(delivered))
    if not run.receive(t, raw, at(known)) or run.receive(t, raw, at(known)):
        raise ValueError("凭证未能去重")


def both(run: PlanRelay, message: Update, n: int):
    run.reconcile(at(n))
    a, b = [send(run, message, ch, n) for ch in CHANNELS]
    prove(run, a, n + 10, n + 10)
    prove(run, b, n + 40, n + 40)


def receipt(run: PlanRelay, channel: Channel, now=1600):
    return [asdict(x) for x in run.received(channel, at(now))]


def chart(run: PlanRelay, only: Channel | None = None):
    return [
        [
            row.start_s,
            row.quote.visible_s if row.quote else None,
            row.quote.ask_fen if row.quote else None,
            row.status,
        ]
        for row in run.review(at(1600), only=only)
    ]


def path(folder: Path, case: Case):
    cls = RejectedRelay if case == "refused" else PlanRelay
    with cls(folder) as run:
        setup(run)
        online(run, -60)
        both(run, Update.PLAN, -60)
        if run.review(at(-1)):
            raise ValueError("计划预告不应启动计时")
        if case == "refused":
            both(run, Update.REFUSED, 0)
            if run.review(at(1600)):
                raise ValueError("拒绝不会产生委托")
            run.reconcile(at(1600))
        else:
            run.reconcile(at(0))
            mobile = send(
                run, Update.ORDER, "phone", 0, "disconnect" if case == "lost" else "accept"
            )
            mail = send(
                run,
                Update.ORDER,
                "email",
                0,
                "disconnect" if case == "lost" else "temporary" if case == "retry" else "accept",
            )
            if case == "retry":
                prove(run, mobile, 10, 10)
                mail = send(run, Update.ORDER, "email", 60, "accept", mail)
                prove(run, mail, 100, 100)
            elif case == "late":
                prove(run, mail, 40, 40)
                prove(run, mobile, 10, 100)
            elif case == "both":
                prove(run, mobile, 10, 10)
                prove(run, mail, 40, 40)
            initial = chart(run)
            run.reconcile(at(960))
            if any(run.handoff(m, ch, at(960)) for m, ch in product(Update, CHANNELS)):
                raise ValueError("第一笔成交时不应提前发送或重发旧消息")
            for message, n in (
                (Update.MERGED, 963),
                (Update.CANCELLED, 1500),
                (Update.CORRECTION, 1560),
            ):
                both(run, message, n)
            if initial != chart(run):
                raise ValueError("后续提醒改动委托计时")
        return dict(
            name=case,
            orders=[
                [x[k] for k in ("channel", "number", "state")] for x in run.history(Update.ORDER)
            ],
            phone=receipt(run, "phone"),
            email=receipt(run, "email"),
            comparisons=[chart(run, c) for c in PAIRS],
        )


def opportunity(cls: type[PlanRelay], phone: Permit, email: Permit, n: int):
    with TemporaryDirectory() as root, cls(Path(root)) as run:
        setup(run, phone, email)
        online(run, n)
        run.reconcile(at(n))
        result = []
        for ch in CHANNELS:
            for msg in Update:
                if run.handoff(msg, ch, at(n)):
                    result.append((ch, msg.value))
        return result


def expected(ok: bool, n: int) -> str | None:
    if n < 0:
        return "B1-P1"
    if not ok:
        return "B1-R1" if n < 3600 else None
    if n < 960:
        return "B1-O1"
    if n < 963 or n >= 1560:
        return None
    return "B1-F2" if n < 1500 else "B1-C1"


def reconnect():
    cases = 0
    totals = Counter()
    for cls, p, m, n in product((PlanRelay, RejectedRelay), MODES, MODES, AT):
        actual = opportunity(cls, p, m, n)
        target = expected(cls is PlanRelay, n)
        wanted = [
            (k, target)
            for k, mode in (("phone", p), ("email", m))
            if mode is Permit.CONTINUE and target
        ]
        if actual != wanted:
            raise ValueError((p, m, n, actual, wanted))
        cases += 1
        totals.update(name for _, name in actual)
    return dict(cases=cases, dispatches=dict(totals))


def matrix(folder: Path, p: Stamp, m: Stamp):
    with PlanRelay(folder) as run:
        setup(run)
        online(run, 0)
        pair = [send(run, Update.ORDER, ch, 0) for ch in CHANNELS]
        for known, i in sorted((t, i) for i, t in enumerate((p, m)) if t is not None):
            prove(run, pair[i], (10, 40)[i], known)
        return [chart(run, only)[1:] for only in PAIRS]


def target(p: Stamp, m: Stamp, only: Channel | None, d: int):
    # Fixed oracle. Orders of interest start at second 70 or later. Second
    # 71 was not tradable, 72 above limit and the penultimate quote too late.
    starts = []
    if p is not None and only != "email":
        starts.append(max(10 + 60 * d, p))
    if m is not None and only != "phone":
        starts.append(max(40 + 60 * d, m))
    if not starts:
        return [None, None, None, "送达未证实"]
    t = min(starts)
    if t >= 1500:
        return [t, None, None, "计划已失效"]
    for instant, ask in ((75, 2045), (311, 2036), (911, 2048)):
        if instant > t:
            return [t, instant, ask, "候选报价"]
    return [t, None, None, "无合格报价"]


def compare():
    values = Counter()
    for p, m in product(PHONES, MAIL):
        with TemporaryDirectory() as root:
            actual = matrix(Path(root), p, m)
        oracle = [[target(p, m, only, d) for d in (1, 5, 15, 30)] for only in PAIRS]
        if actual != oracle:
            raise ValueError((p, m, actual, oracle))
        values.update(item[-1] for group in actual for item in group)
    return dict(comparisons=values.total(), counts=dict(values))


def report():
    cases = []
    for case in CASES:
        with TemporaryDirectory() as root:
            cases.append(path(Path(root), case))
    return dict(paths=cases, connection=reconnect(), quotes=compare())


def render() -> str:
    return json.dumps(report(), indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    value = render()
    if parser.parse_args().write:
        OUT.write_text(value, encoding="utf-8")
    elif OUT.read_text(encoding="utf-8") != value:
        raise SystemExit("B-TEST / 1.0 的回执或时钟发生变化")
    data = json.loads(value)
    print(data["connection"], data["quotes"])
