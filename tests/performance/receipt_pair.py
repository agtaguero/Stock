"""Fixed B-PAIR/1 inputs. Never send to a remote recipient or read application data."""

import argparse
import json
import os
from collections import Counter
from datetime import datetime
from itertools import permutations
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_order_events import ZERO, Update
from services.following.p2_queue import CHANNELS, Channel, Handoff
from services.following.p2_receipt_pair import PairedPlan
from services.foundation.rehearsal import second
from tests.performance.order_notices import at, online, setup
from tests.performance.p2_wire import dsn, phone_proof, round_trip

OUTPUT = Path("docs/evidence/p2/receipt-pair.json")
STEPS = (0, 45, 74, 75, 100)
CHOICES = ("phone-accept", "phone-proof", "email-accept", "email-proof")
CUTS: tuple[Channel | None, ...] = ("phone", "email", None)


def ticket(run: PairedPlan, ch: Channel, event: Update = Update.ORDER, start: int = 0) -> Handoff:
    result = run.handoff(event, ch, at(start))
    if result is None:
        raise ValueError("交接未获许可")
    return result


def pair_at(run: PairedPlan, t: Handoff, cut: datetime):
    view = run.status(t, cut)
    return [
        view.state,
        *(
            n - second(ZERO) if n is not None else None
            for n in (view.accepted, view.proof, view.received, view.known)
        ),
    ]


def check_stages(order: tuple[str, ...], i: int):
    stamps = dict(zip(order[:i], STEPS[1 : i + 1], strict=True))
    records = []
    for c, when in (("phone", 10), ("email", 40)):
        ack = stamps.get(c + "-accept")
        proof = stamps.get(c + "-proof")
        if ack is not None and proof is not None:
            records.append(["confirmed", ack, proof, when, max(ack, proof)])
        else:
            records.append(
                ["accepted" if ack else "proof" if proof else "unknown", ack, proof, None, None]
            )
    return records


def independent(order: tuple[str, ...], i: int, ch: Channel | None, cut: int):
    # No shared pairing or quoting code. Only the fixture's four eligible asks
    # can follow an order or a paired receipt, including the original order.
    def ready(wait: int) -> int | None:
        if wait == 0:
            return 0
        options = []
        for k, t in (("phone", 10), ("email", 40)):
            if ch and k != ch:
                continue
            indices = [j for j, part in enumerate(order[:i], 1) if part.startswith(k + "-")]
            if len(indices) == 2:
                options.append(max(t + wait * 60, STEPS[indices[1]]))
        return min(options, default=None)

    rows = []
    for wait in (0, 1, 5, 15, 30):
        start = ready(wait)
        eligible = (
            None
            if start is None
            else next(
                (
                    (stamp, price)
                    for stamp, price in ((1, 2040), (75, 2045), (311, 2036), (911, 2048))
                    if start < stamp <= cut
                ),
                None,
            )
        )
        if eligible:
            rows.append([start, *eligible, "候选报价"])
        else:
            rows.append(
                [
                    start,
                    None,
                    None,
                    "送达未证实"
                    if start is None
                    else "计划已失效"
                    if start >= 1500
                    else "无合格报价",
                ]
            )
    return rows


def state(run: PairedPlan, issued: list[Handoff], order: tuple[str, ...], i: int, end: int):
    phones = [pair_at(run, t, at(STEPS[i])) for t in issued]
    if phones != check_stages(order, i):
        raise ValueError("受理与证明时刻不符")
    tests = []
    for channel in CUTS:
        actual = [
            [
                x.start_s,
                x.quote.visible_s if x.quote else None,
                x.quote.ask_fen if x.quote else None,
                x.status,
            ]
            for x in run.review(at(end), only=channel)
        ]
        if actual != independent(order, i, channel, end):
            raise ValueError(("时点复核失败", order, i, channel, end))
        tests.append(actual)
    return dict(channels=phones, results=tests)


def series(folder: Path, order: tuple[str, ...]):
    steps = []
    with PairedPlan(folder) as run:
        setup(run)
        online(run, 0)
        both = [ticket(run, c) for c in CHANNELS]
        messages = [round_trip(t, sent=at(0)) for t in both]
        proofs = [phone_proof(both[0], at(10)), dsn(both[1], at(40))]
        steps.append(state(run, both, order, 0, 1500))

        def feed(current: PairedPlan, i: int):
            item = order[i - 1]
            j = 0 if item.startswith("phone") else 1
            moment = at(STEPS[i])
            if item.endswith("accept"):
                if not current.observe(messages[j], moment) or current.observe(messages[j], moment):
                    raise ValueError("受理记录去重失败")
            else:
                first = current.receive(both[j], proofs[j], moment)
                if first != ((both[j].channel + "-accept") in order[:i]) or current.receive(
                    both[j], proofs[j], moment
                ):
                    raise ValueError("送达记录去重失败")
            steps.append(state(current, both, order, i, 1500))

        feed(run, 1)
        feed(run, 2)
    with PairedPlan(folder) as resumed:
        resumed.begin(at(STEPS[2]))
        if state(resumed, both, order, 2, 1500) != steps[2]:
            raise ValueError("重启改变历史")
        feed(resumed, 3)
        feed(resumed, 4)
        for i, cut in enumerate(STEPS):
            state(resumed, both, order, i, cut)
        if resumed.pending() or len(resumed.history(Update.ORDER)) != 2:
            raise ValueError("漏记或多交接")
    return dict(order=order, steps=steps)


def interrupt(folder, channel, reverse, point):
    run = PairedPlan(folder)
    setup(run)
    online(run, 0)
    t = ticket(run, channel)
    ack = round_trip(t, sent=at(0))
    proof = (phone_proof if channel == "phone" else dsn)(t, at(10))
    for i in range(2):
        if point == i * 2:

            def crash(statement):
                if statement.strip() == "COMMIT":
                    os._exit(81 + point)

            run._db.set_trace_callback(crash)
        if bool(i) == reverse:
            run.observe(ack, at(20 + i))
        else:
            run.receive(t, proof, at(20 + i))
        if point == i * 2 + 1:
            os._exit(81 + point)
    raise AssertionError("missed forced exit")


def render():
    cases = []
    for order in permutations(CHOICES):
        with TemporaryDirectory() as tmp:
            cases.append(series(Path(tmp), order))
    return (
        json.dumps(
            dict(version="B-PAIR/1", slots=STEPS, orders=cases),
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n"
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    result = render()
    if cli.parse_args().write:
        OUTPUT.write_text(result, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != result:
        raise SystemExit("两路回执配对复验结果不符")
    items = json.loads(result)["orders"]
    for n in range(5):
        print(n, Counter(i["steps"][n]["results"][2][1][2] for i in items))
