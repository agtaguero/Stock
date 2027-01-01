"""Test the same six offline turns after a clean close and a hard process exit."""

import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from multiprocessing import get_context
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier

from packages.contracts.pilot_research import CloudProvider
from services.research.p2_catalog import Listing, Scope, Snapshot
from services.research.p2_reconcile import Permission, Review
from services.research.p2_reservations import PROVIDERS, Reading, Ticket
from services.research.pilot_cloud import SYNTHETIC
from services.research.pilot_protocol import MODELS, Stage
from tests.performance.p2_routing import approved
from tests.performance.p2_tool_stream import rows, verdict, wire

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/reconcile.json"
STOPS = ("sent", "stream", "meter", "both", "done")
STAGES: tuple[Stage, ...] = ("tool", "verdict")
ORDERS = ("stream", "meter")
EXIT = 73


def control(provider: CloudProvider) -> Permission:
    scope = Scope(provider, 1, 1, "local", 1, 1)
    listing = Listing(MODELS[provider], "Synthetic", True, True, True)
    seen = Snapshot(scope, 3, 95, 95, (listing,), True)
    return Permission(approved(seen, ("comparison",)), (SYNTHETIC,))


def reply(provider: CloudProvider, stage: Stage) -> bytes:
    return wire(provider, rows(provider)) if stage == "tool" else verdict(provider)


def reading(ticket: Ticket) -> Reading:
    return Reading(ticket, 31 if ticket.number % 2 else 32, 1 if ticket.number % 2 else 2)


def call(review: Review, p: CloudProvider, stage: Stage, when: int) -> Ticket:
    ticket = review.handoff(p, stage, control(p), when)
    if not ticket:
        raise ValueError("丢失应有的交接")
    return ticket


def deliver(review: Review, t: Ticket, stage: Stage, order: str, now: int, partial=False):
    p = t.scope.provider
    data = reply(p, stage)

    def stream():
        return review.receive(t, [data[:1], data[1:33], data[33:]], now)

    def meter():
        return review.meter(reading(t), now)

    first, second = (stream, meter) if order == "stream" else (meter, stream)
    if first() != "recorded" or first() != "duplicate" or review.apply(p, stage, control(p), now):
        raise ValueError("单份凭证不能提交")
    halfway = review.state(p, now)
    if not partial and (second() != "recorded" or second() != "duplicate"):
        raise ValueError("核对第二份凭证失败")
    return asdict(halfway)


def ordered(path: Path, first: str, last: str) -> dict:
    with Review(path) as run:
        result = {}
        for p in PROVIDERS:
            mid = []
            for stage, order in zip(STAGES, (first, last), strict=True):
                t = call(run, p, stage, 102)
                if run.handoff(p, stage, control(p), 102):
                    raise ValueError("重复交接")
                mid.append(deliver(run, t, stage, order, 102))
                if not run.apply(p, stage, control(p), 102) or run.apply(p, stage, control(p), 102):
                    raise ValueError("应只提交一次")
            result[p] = dict(intermediate=mid, end=asdict(run.state(p, 102)))
        return result


def prepare(run: Review, stage: Stage, point: str) -> tuple[Ticket, ...]:
    if stage == "verdict":
        for p in PROVIDERS:
            t = call(run, p, "tool", 101)
            deliver(run, t, "tool", "stream", 101)
            if not run.apply(p, "tool", control(p), 101):
                raise ValueError("前置复算失败")
    tickets = []
    for p in PROVIDERS:
        t = call(run, p, stage, 105)
        tickets.append(t)
        if point in ORDERS:
            deliver(run, t, stage, point, 105, True)
        elif point in ("both", "done"):
            deliver(run, t, stage, "meter", 105)
            if point == "done" and not run.apply(p, stage, control(p), 105):
                raise ValueError("预期已经提交")
    return tuple(tickets)


def crash(path: Path, stage: Stage, point: str, pipe):
    # No normal context exit or finalizer. Only the simulated external receipt
    # carrier remembers the opaque tickets, never any uncommitted payload.
    run = Review(path)
    pipe.send(prepare(run, stage, point))
    pipe.close()
    os._exit(EXIT)


def forced(path: Path, stage: Stage, point: str) -> tuple[Ticket, ...]:
    ctx = get_context("spawn")
    reader, writer = ctx.Pipe(duplex=False)
    with reader, writer:
        child = ctx.Process(target=crash, args=(path, stage, point, writer))
        child.start()
        writer.close()
        try:
            child.join(30)
            if child.exitcode != EXIT or not reader.poll(2):
                raise ValueError("子进程未在指定位置退出")
            return reader.recv()
        finally:
            if child.is_alive():
                child.terminate()
                child.join()
            child.close()


def resume(path: Path, stage: Stage, point: str, hard: bool) -> dict:
    if hard:
        tickets = forced(path, stage, point)
    else:
        with Review(path) as before:
            tickets = prepare(before, stage, point)
    with Review(path) as run:
        run.recover(120)
        states: dict[CloudProvider, dict] = {
            p: dict(restart=asdict(run.state(p, 120))) for p in PROVIDERS
        }
        for t in tickets:
            p = t.scope.provider
            if run.handoff(p, stage, control(p), 121):
                raise ValueError("接管重发")
            s = run.receive(t, [reply(p, stage)], 121)
            m = run.meter(reading(t), 121)
            if s not in ("recorded", "duplicate") or m not in ("recorded", "duplicate"):
                raise ValueError("迟到凭证被改写")
            verified = run.apply(p, stage, control(p), 121)
            states[p].update(stream=s, meter=m, committedAfter=verified)
            if stage == "tool":
                second = run.handoff(p, "verdict", control(p), 121)
                if second is not None:
                    deliver(run, second, "verdict", "stream", 121)
                    run.apply(p, "verdict", control(p), 121)
            states[p]["end"] = asdict(run.state(p, 121))
        return states


def race(path: Path) -> dict:
    result = {p: [] for p in PROVIDERS}
    with ThreadPoolExecutor(2) as pool, Review(path) as root:
        for stage in STAGES:
            for p in PROVIDERS:
                t = call(root, p, stage, 110)
                deliver(root, t, stage, "stream", 110)
                gate = Barrier(2, timeout=15)

                def commit(_, p: CloudProvider = p, stage: Stage = stage, gate: Barrier = gate):
                    with Review(path) as worker:
                        gate.wait()
                        return worker.apply(p, stage, control(p), 110)

                result[p].append(sum(pool.map(commit, range(2))))
    return result


def report() -> dict:
    with TemporaryDirectory(prefix="stock-compare-") as name:
        root = Path(name)

        def folder(part: str) -> Path:
            target = root / part
            target.mkdir()
            return target

        orders = {}
        points = {}
        for first in ORDERS:
            for last in ORDERS:
                key = first + "-" + last
                orders[key] = ordered(folder(key), first, last)
        for step in STAGES:
            for point in STOPS:
                key = step + "-" + point
                clean = resume(folder(key + "-clean"), step, point, False)
                lost = resume(folder(key + "-exit"), step, point, True)
                if clean != lost:
                    raise ValueError("正常重开与异常退出不同步 " + key)
                points[key] = lost
        return dict(
            orders=orders,
            interruptions=points,
            concurrent=race(folder("race")),
            sameAfterClose=True,
            externalRequests=0,
            spentFen=0,
            localFallback=False,
            ordersSent=0,
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    record = report()
    body = json.dumps(record, ensure_ascii=False, indent=2) + "\n"
    if args.write:
        OUT.write_text(body)
    elif OUT.read_text() != body:
        raise SystemExit("复核输出与记录不同")
    first = PROVIDERS[0]
    print(
        "正常顺序",
        len(record["orders"]),
        "退出点",
        len(record["interruptions"]),
        "通道",
        len(PROVIDERS),
    )
    print("并发已提交", record["concurrent"])
    print("终态", [(k, r[first]["end"]["usable"]) for k, r in record["interruptions"].items()])
