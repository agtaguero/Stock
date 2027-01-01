"""Generate fixed recipient and sender readings using the local B-TEST wire peers."""

import argparse
import json
from base64 import b64encode
from email import policy
from email.parser import BytesParser
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_background import Permit
from services.following.p2_device import Arrival, Device, Side
from services.following.p2_envelopes import encode
from services.following.p2_order_events import ZERO, Update
from services.following.p2_order_relay import PlanRelay
from services.following.p2_queue import CHANNELS, Channel, Handoff
from services.foundation.rehearsal import second
from tests.performance.order_notices import at, online, prove, send, setup

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/inbox-order.json"
SCHEDULE = (
    (-60, Update.PLAN),
    (0, Update.ORDER),
    (963, Update.MERGED),
    (1500, Update.CANCELLED),
    (1560, Update.CORRECTION),
)
SIDES: tuple[Side, ...] = ("recipient", "sender")
CASES = ("normal", "delayed", "simultaneous", "lateProof", "resubscribe")
OFF = 1550
BASE = second(ZERO)


def require(ok: bool):
    if not ok:
        raise ValueError("收件顺序与已知凭证不符")


def times(case: str, ch: Channel, m: Update, start: int) -> tuple[int, int]:
    mobile = ch == "phone"
    received = start + (10 if mobile else 40)
    if m in (Update.ORDER, Update.MERGED):
        if case == "delayed" or (case == "resubscribe" and not mobile):
            if m is Update.ORDER:
                received = 1580 if mobile else 1620
            else:
                received = 1630 if mobile else 1640
        if case == "simultaneous":
            received = 1570 if mobile else 1600
    observed = received + (2 if mobile else 1)
    if case == "lateProof":
        if mobile and m is Update.ORDER:
            observed = 100
        if not mobile and m is Update.CANCELLED:
            observed = 1561
    return received, observed


def record(path: Path, case: str):
    pending = []
    with PlanRelay(path) as run:
        setup(run)
        online(run, -60)

        def advance(n: int):
            while pending and pending[0][0] <= n:
                known, received, t = pending.pop(0)
                prove(run, t, received, known)

        for start, msg in SCHEDULE:
            if start == 1560 and case == "resubscribe":
                advance(OFF)
                run.window(True, at(OFF))
                run.follow("email", False, at(OFF))
                run.follow("email", True, at(OFF + 1))
                require(run.permit("email", Permit.CONTINUE, at(OFF + 1)))
                run.window(False, at(OFF + 2))
            advance(start)
            require(run.reconcile(at(start)))
            for ch in CHANNELS:
                if (
                    msg is Update.CORRECTION
                    and ch == "email"
                    and case in ("lateProof", "resubscribe")
                ):
                    require(run.handoff(msg, ch, at(start)) is None)
                    continue
                t = send(run, msg, ch, start)
                got, known = times(case, ch, msg, start)
                pending.append((known, got, t))
            pending.sort(key=lambda x: x[0])
        advance(1643)
        require(not pending and not run.pending())
        require(run.reconcile(at(1643)))
        for ch in CHANNELS:
            require(run.handoff(Update.CORRECTION, ch, at(1643)) is None)
    with PlanRelay(path) as run:
        run.begin(at(1650))
        require(not run.pending())
        data = {}
        for i, ch in enumerate(CHANNELS):
            rows = []
            for start, msg in SCHEDULE:
                found = [r for r in run.history(msg) if r["channel"] == ch]
                if (
                    msg is Update.CORRECTION
                    and ch == "email"
                    and case in ("lateProof", "resubscribe")
                ):
                    require(not found)
                    continue
                require(len(found) == 1 and found[0]["state"] == "confirmed")
                record = found[0]
                require(
                    record["number"] == 1
                    and record["accepted"] == record["started"] == BASE + start
                )
                got, proof = record["received"] - BASE, record["observed"] - BASE
                require((got, proof) == times(case, ch, msg, start))
                rows.append(Arrival(msg, ch, got, proof))
            detail = run.received(ch, at(1650))
            require([e.event for e in detail] == [r.item for r in rows])
            require(
                (detail[-1].filled, detail[-1].cancelled, detail[-1].remaining) == (700, 700, 0)
            )
            require(detail[-1].obsolete == (detail[-1].event is Update.CANCELLED))
            withdrawal = OFF if case == "resubscribe" and ch == "email" else None
            data[ch] = timeline(tuple(rows), ch, withdrawal)
            require(
                Device(ch, tuple(rows), withdrawn=withdrawal).at(1650, "sender").eligible_order
                == (run.proofs(at(1650))[i] is not None)
            )
    return data


def timeline(rows: tuple[Arrival, ...], channel: Channel, withdrawn: int | None):
    device = Device(channel, rows, withdrawn=withdrawn)
    tracks = {}
    for side in SIDES:
        track = []
        times = {
            -60,
            0,
            960,
            1500,
            1560,
            5160,
            *[row.observed for row in rows],
            *[row.received for row in rows],
        }
        if withdrawn is not None:
            times.add(withdrawn)
        for n in sorted(times):
            snap = device.at(n, side)
            value = dict(
                state=snap.state,
                current=snap.current,
                visible=len(snap.seen),
                proven=sum(k.observed is not None for k in snap.seen),
                origin=snap.eligible_order,
            )
            if not track or track[-1]["view"] != value:
                track.append(dict(second=n, view=value))
        tracks[side] = track
    return dict(
        arrivals=[dict(item=a.item, got=a.received, known=a.observed) for a in rows],
        stop=withdrawn,
        tracks=tracks,
    )


def previews():
    # Fixed public exercise namespace. Never export a random database/copy id.
    scope = "b1" * 16
    docs = {}
    previous = ""
    for start, msg in SCHEDULE:
        phone = json.loads(encode(Handoff(scope, msg, "phone", 1)).content)
        wire = encode(Handoff(scope, msg, "email", 1)).content
        email = BytesParser(policy=policy.default).parsebytes(wire)
        require(email.get_content_type() == "text/plain" and not email.is_multipart())
        require(email["Subject"] == phone["title"])
        if msg is Update.CANCELLED:
            previous = str(email["Message-ID"])
        if msg is Update.CORRECTION:
            require(bool(previous) and email["In-Reply-To"] == email["References"] == previous)
        docs[msg.value] = dict(
            start=start,
            title=phone["title"],
            phone=phone["message"],
            text=email.get_content().strip().replace("\r\n", "\n"),
            mail=b64encode(wire).decode("ascii"),
        )
    return docs


def report():
    with TemporaryDirectory() as folder:
        results = {}
        for case in CASES:
            path = Path(folder) / case
            path.mkdir()
            results[case] = record(path, case)
    return {"examples": previews(), "scenarios": results}


def render():
    return json.dumps(report(), ensure_ascii=False, indent=2, allow_nan=False) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    result = render()
    if args.write:
        OUT.write_text(result, encoding="utf-8")
    else:
        require(OUT.read_text(encoding="utf-8") == result)
    print(
        len(CASES),
        "paths",
        sum(
            len(v["arrivals"]) for x in json.loads(result)["scenarios"].values() for v in x.values()
        ),
        "records",
    )
