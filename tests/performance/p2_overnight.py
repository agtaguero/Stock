"""B-ROLL / 1. Same seven publications, independent SQLite and transport replay."""

import argparse
import json
import os
from collections import Counter
from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timedelta
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_background import Permit, RollRelay
from services.following.p2_batches import (
    BUY,
    CONNECT,
    GAP,
    GRANTS,
    LATENCY,
    NEW_YEAR,
    SELL,
    RollMessage,
    proof,
)
from services.following.p2_queue import CHANNELS, Channel, Handoff
from services.foundation.rehearsal import second
from services.simulation.p2_overnight import BUYS, SELLS, observe, team
from services.simulation.p2_shared import Tie
from services.simulation.p2_shared import inputs as book_inputs

from .p2_shared import ROOT, cases, digest
from .p2_transport import required, verify
from .p2_wire import dsn, phone_proof, round_trip

INPUT = ROOT / "overnight-input.json"
REPORT = ROOT / "overnight.json"
TICK = timedelta(seconds=1)
BASE = second(BUY)
TIES: tuple[Tie, ...] = ("A1", "B1")
LINKS = tuple(product(CONNECT, GRANTS))


def inputs() -> dict:
    return dict(
        version="B-ROLL/1",
        shared=digest(book_inputs()),
        start=BUY.isoformat(),
        sell=SELL.isoformat(),
        gap=GAP,
        connects=list(CONNECT.items()),
        grants=GRANTS,
        latency=LATENCY,
        buys=BUYS,
        sells=SELLS,
    )


def activate(q: RollRelay, t: datetime, mask: str, *, subscribe: bool = False) -> None:
    q.window(True, t)
    for c in CHANNELS:
        if subscribe:
            q.follow(c, True, t)
        if mask in (c, "both"):
            verify(q.permit(c, Permit.CONTINUE, t))
    q.window(False, t)


def replay(link: str, mask: str) -> list:
    """No decisions from the arithmetic oracle. Process relay events in observed order."""
    connected = CONNECT[link]
    moments = {NEW_YEAR, GAP - 1}
    for item in RollMessage:
        moments.update((second(item.start) - BASE, second(item.end) - BASE))
    if connected is not None:
        moments.add(connected)
    checks = moments.copy()
    waiting: dict[int, list[tuple[Handoff, bytes]]] = {}
    with TemporaryDirectory() as folder, RollRelay(Path(folder)) as q:
        q.begin(BUY - TICK)
        activate(q, BUY - TICK, "both", subscribe=True)
        while moments:
            t = min(moments)
            moments.remove(t)
            at = BUY + t * TICK
            if t == GAP - 1:
                activate(q, at, mask)
            if t == connected:
                q.link(True, at)
            for ticket, packet in waiting.pop(t, []):
                verify(q.receive(ticket, packet, at))
                verify(not q.receive(ticket, packet, at))
            if t not in checks:
                continue
            if not q.reconcile(at):
                verify(connected is None or t < connected)
                continue
            verify(connected is not None and t >= connected)
            for message, channel in product(RollMessage, CHANNELS):
                if t not in (connected, NEW_YEAR) and at not in (message.start, message.end):
                    continue
                ticket = q.handoff(message, channel, at)
                if not ticket:
                    continue
                verify(message.start <= at < message.end and ticket.attempt == 1)
                if link == "no_phone" and channel == "phone":
                    verify(not q.observe(round_trip(ticket, "disconnect", sent=at), at))
                    continue
                verify(q.observe(round_trip(ticket, sent=at), at))
                delay, lag = (10, 18) if channel == "phone" else (40, 46)
                arrival = at + delay * TICK
                payload = (phone_proof if channel == "phone" else dsn)(ticket, arrival)
                notice = t + lag
                if link == "late" and message.version == 1:
                    notice = 90 if message is RollMessage.BUY_ORDER else GAP + 361
                verify(notice > t)
                moments.add(notice)
                waiting.setdefault(notice, []).append((ticket, payload))
        verify(not waiting)
        result = []
        for message in RollMessage:
            for row in reversed(q.history(message)):
                if row["number"] is None:
                    continue
                verify(row["number"] == 1 and row["state"] in {"confirmed", "unknown"})
                result.append(
                    [
                        message.value,
                        row["channel"],
                        *[
                            row[k] - BASE if row[k] is not None else None
                            for k in ("started", "received", "observed")
                        ],
                    ]
                )
        verify(len(q.pending()) == sum(r[-1] is None for r in result))
        return result


def crash(path: Path, channel: Channel, point: int) -> None:
    """Leave E1.1 unresolved and crash within or after each E2 transaction."""

    class Interrupted(RollRelay):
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
    q.begin(BUY - TICK)
    activate(q, BUY - TICK, "both", subscribe=True)
    q.link(True, BUY)
    verify(q.reconcile(BUY))
    required(q.handoff(RollMessage.BUY_ORDER, channel, BUY))
    activate(q, SELL - TICK, channel)
    q.mark = 0
    verify(q.reconcile(SELL))
    q.mark = 2
    t = required(q.handoff(RollMessage.SELL_ORDER, channel, SELL))
    q.mark = 4
    verify(q.observe(round_trip(t, sent=SELL), SELL))
    q.mark = 6
    elapsed, seen = LATENCY[channel]
    payload = (phone_proof if channel == "phone" else dsn)(t, SELL + elapsed * TICK)
    verify(q.receive(t, payload, SELL + seen * TICK))
    raise ValueError("没有指定退出点")


def registered(link: str, mask: str) -> list:
    _, events = team(200000, "A1")
    return [
        [m.key, c, reply.sent, reply.delivered, reply.known]
        for m, c in product(events, CHANNELS)
        if (reply := proof(m, link, c, mask))
    ]


def run() -> dict:
    wires = []
    for link, mask in LINKS:
        actual = replay(link, mask)
        verify(registered(link, mask) == actual)
        wires.append(
            dict(
                link=link,
                renewed=mask,
                trace=digest(actual),
                sent=len(actual),
                missing=sum(a[-1] is None for a in actual),
            )
        )
    groups = []
    by_day = [Counter(), Counter()]
    carried = Counter()
    for (capital, minutes, via), tie in product(cases(), TIES):
        _, events = team(capital, tie)
        paths = []
        for link, mask in LINKS:
            item = observe(capital, minutes, via, tie, link, mask)
            for i, part in enumerate((item.first, item.second)):
                by_day[i][part.result] += 1
            carried[str(item.overnight[-1])] += 1
            paths.append(item.report())
        groups.append(
            dict(
                capital=capital,
                minutes=minutes,
                via=via,
                tie=tie,
                source=digest([asdict(x) for x in events]),
                trace=digest(paths),
            )
        )
    return dict(
        inputs=digest(inputs()), wires=wires, groups=groups, results=by_day, carried=carried
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    save = parser.parse_args().write
    data = run()
    for dest, content in ((INPUT, inputs()), (REPORT, data)):
        payload = (json.dumps(content, allow_nan=False, separators=(",", ":")) + "\n").encode()
        if save:
            dest.write_bytes(payload)
        if dest.read_bytes() != payload:
            raise ValueError("与跨日登记结果不一致")
    print(
        len(data["groups"]) * len(data["wires"]),
        "cells",
        sum(w["sent"] for w in data["wires"]),
        "handoffs",
        sum(w["missing"] for w in data["wires"]),
        "unknown",
        data["results"],
        data["carried"],
    )


if __name__ == "__main__":
    main()
