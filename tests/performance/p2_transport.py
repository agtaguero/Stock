"""Fixed application-visible transport cases. All messages are entirely fictional."""

import argparse
import json
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.delay import confirmed_starts
from services.following.p2_envelopes import Reply
from services.following.p2_queue import Handoff, Message, Watch
from services.following.p2_relay import RelayQueue, WatchRelay
from services.foundation.rehearsal import second

from .p2_wire import dsn, phone_proof, round_trip

OUTPUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/transport.json"


def required(ticket: Handoff | None) -> Handoff:
    if not ticket:
        raise RuntimeError("应有一次独立交接")
    return ticket


def verify(test: bool):
    if not test:
        raise RuntimeError("测试通道时点与合成证据不一致")


def history(q: RelayQueue | WatchRelay, m: Message | Watch) -> list[dict]:
    def relative(t):
        return t - second(m.start) if t is not None else None

    return [
        dict(
            channel=r["channel"],
            attempt=r["number"],
            state=r["state"],
            sent=relative(r["started"]),
            accepted=relative(r["accepted"]),
            delivered=relative(r["received"]),
            known=relative(r["observed"]),
        )
        for r in q.history(m)
    ]


def two_days(path: Path, store: type[RelayQueue] = RelayQueue) -> dict:
    with store(path) as q:
        for name in ("phone", "email"):
            q.follow(name, True, Message.BUY_ORDER.start - timedelta(minutes=1))
    result = {}
    for order in (Message.BUY_ORDER, Message.SELL_ORDER):

        def at(seconds: int, origin: datetime = order.start) -> datetime:
            return origin + timedelta(seconds=seconds)

        first = order is Message.BUY_ORDER
        with store(path) as q:
            verify(q.publish(order, at(0)))
            phone = required(q.handoff(order, "phone", at(1)))
            mobile = round_trip(phone, "accept" if first else "disconnect")
            email = required(q.handoff(order, "email", at(2)))
            mail = round_trip(email, "temporary" if first else "accept")
            verify(q.observe(mobile, at(3)) is first)
            if first:
                verify(q.observe(mail, at(3)))
                email = required(q.handoff(order, "email", at(4), retry_of=email))
                mail = round_trip(email)
            verify(q.receipts(order) == (None, None))
        # Discard all in-memory mobile state. Match the late proof after reopening.
        with store(path) as q:
            verify(q.handoff(order, "phone", at(6), retry_of=phone) is None)
            if first:
                verify(q.receive(phone, phone_proof(phone, at(10)), at(10)))
            verify(q.observe(mail, at(11)))
            verify(q.receipts(order) == (10 if first else None, None))
        with store(path) as q:
            proof = dsn(email, at(40))
            verify(q.receive(email, proof, at(41)))
            verify(not q.receive(email, proof, at(42)))
            verify(q.receipts(order, known_by=at(40)) == (10 if first else None, None))
            receipts = q.receipts(order, known_by=at(41))
            original = min(t for t in receipts if t is not None)
            start = confirmed_starts(*q.confirmations(order, known_by=at(41)))[1].start_s
            result[order.value] = dict(
                entries=history(q, order),
                first=original,
                plus60=start,
                beforePrint=start is not None and start < 75,
            )

        close = Message(order.plan + ".2")
        change = Message(order.plan + ".3")
        with store(path) as q:
            verify(q.publish(close, close.start))
            verify(q.handoff(order, "phone", close.start) is None)
            p = required(q.handoff(close, "phone", close.start))
            e = required(q.handoff(close, "email", close.start))
            verify(not q.observe(round_trip(p, "disconnect"), close.start + timedelta(seconds=2)))
            r = round_trip(e)
            verify(q.observe(r, close.start + timedelta(seconds=3)))
            seen = close.start + timedelta(seconds=40)
            verify(q.receive(e, dsn(e, seen), seen))
            result[close.value] = dict(entries=history(q, close))
        with store(path) as q:
            verify(q.publish(change, change.start))
            verify(q.handoff(change, "phone", change.start) is None)
            e = required(q.handoff(change, "email", change.start))
            verify(q.observe(round_trip(e), change.start + timedelta(seconds=2)))
            seen = change.start + timedelta(seconds=20)
            verify(q.receive(e, dsn(e, seen), seen))
            verify(q.receipts(order) == receipts)
            result[change.value] = dict(entries=history(q, change))
    return result


def retained(path: Path) -> dict:
    risk = Watch.RISK
    exit_event = Watch.EXIT
    with WatchRelay(path) as q:
        q.configure("phone", risk.start - timedelta(minutes=1), team=True, retained=False)
        q.configure("email", risk.start - timedelta(minutes=1), team=False, retained=True)
        verify(q.publish(risk, risk.start))
        p = required(q.handoff(risk, "phone", risk.start))
        e = required(q.handoff(risk, "email", risk.start))
        decisions: tuple[Reply, ...] = (round_trip(p), round_trip(e))
        for reply in decisions:
            verify(q.observe(reply, risk.start + timedelta(seconds=3)))
        q.configure("phone", risk.start + timedelta(seconds=4), team=False, retained=False)
        copy = path / "copy"
        copy.mkdir()
        q.restore(copy)
    with WatchRelay(copy) as q:
        verify(not q.pending())
        q.publish(exit_event, exit_event.start)
        verify(not q.history(exit_event))
    with WatchRelay(path) as q:
        # A late receipt goes to history even after revocation. No new phone handoff.
        when = risk.start + timedelta(seconds=10)
        verify(q.receive(p, phone_proof(p, when), when))
        when = risk.start + timedelta(seconds=40)
        verify(q.receive(e, dsn(e, when), when))
        verify(q.publish(exit_event, exit_event.start))
        verify(q.handoff(exit_event, "phone", exit_event.start) is None)
        last = required(q.handoff(exit_event, "email", exit_event.start))
        verify(q.observe(round_trip(last), exit_event.start + timedelta(seconds=2)))
        when = exit_event.start + timedelta(seconds=40)
        verify(q.receive(last, dsn(last, when), when))
        return {v.value: dict(entries=history(q, v)) for v in (risk, exit_event)}


def report() -> dict:
    with TemporaryDirectory() as tmp:
        path = Path(tmp)
        return dict(version="B-RELAY/1", events=two_days(path) | retained(path))


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    data = report()
    encoded = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if parser.parse_args().write:
        OUTPUT.write_text(encoded, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != encoded:
        raise SystemExit("测试报文结果与页面记录不一致")
    print(
        data["version"],
        len(data["events"]),
        sum(len(x["entries"]) for x in data["events"].values()),
    )


if __name__ == "__main__":
    run()
