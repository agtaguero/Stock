"""D's independent check of C's three-volume exercise. Uses synthetic streams only."""

import argparse
import json
from collections import Counter
from fractions import Fraction
from itertools import product
from math import ceil
from pathlib import Path
from tempfile import TemporaryDirectory

from services.quant.pilot_study import WINDOWS, evaluate, replicate
from services.research.p2_c_challenge import (
    ROUTES,
    VOLUMES,
    Challenge,
    Grants,
    Question,
)
from services.research.p2_reconcile import Permission
from services.research.p2_reservations import Reading
from services.research.pilot_teams import Seat
from tests.performance.p2_benchmark import answer_stream
from tests.performance.p2_reconcile import control
from tests.performance.p2_routing import approved

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/c-challenge.json"
TIMES = (154, 156, 157, None)
MANAGER = Seat("C", "C-1", "deepseek")
type Time = int | None
type Schedule = tuple[Time, Time, Time, Time]


def grant(n: int) -> Permission:
    p, role = ROUTES[n - 1]
    return Permission(approved(control(p).profile.directory, (role,)), (VOLUMES,))


GRANTS: Grants = grant(1), grant(2)


def request(q: Question) -> dict:
    return json.loads(json.loads(q.body)["messages"][0]["content"])


def proposal(q: Question) -> dict:
    prompt = request(q)
    rows = prompt["rows"]
    threshold = [ceil(3 * Fraction(sum(row["preceding"]), len(row["preceding"]))) for row in rows]
    short = [max(need - r["volume"], 0) for r, need in zip(rows, threshold, strict=True)]
    below = [r["sample"] for r, g in zip(rows, short, strict=True) if g]
    field, data = (("missed", below), ("floors", threshold), ("gaps", short))[q.ticket.number - 1]
    return {"task": prompt["task"], field: data}


def response(q: Question, fault: str = "") -> bytes:
    data = proposal(q)
    if fault == "task":
        data["task"] = "unrelated"
    if fault == "shape":
        data["command"] = "private dummy"
    if fault == "number":
        if q.ticket.number == 1:
            data["missed"].pop()
        else:
            data["floors" if q.ticket.number == 2 else "gaps"][0] += 1
    raw = json.dumps(data)
    if fault == "duplicate":
        raw = '{"task":"earlier",' + raw[1:]
    return answer_stream(q.ticket.scope.provider, raw, fault)


def meter(q: Question, units: int = 1) -> Reading:
    return Reading(q.ticket, 100 + q.ticket.number, units)


def open_question(run: Challenge, n: int, at: int) -> Question:
    q = run.handoff(n, GRANTS, at)
    if not q or run.handoff(n, GRANTS, at):
        raise ValueError("不能漏交或重复交接")
    return q


def post(run: Challenge, q: Question, bill: bool, at: int) -> bool:
    def add():
        if bill:
            return run.meter(meter(q), at)
        wire = response(q)
        return run.receive(q.ticket, (wire[:1], wire[1:41], wire[41:]), at)

    if (add(), add()) != ("recorded", "duplicate"):
        raise ValueError("凭证未正确去重")
    return run.seal(q.ticket, GRANTS, at)


def finished(run: Challenge, q: Question, at: int) -> None:
    if post(run, q, False, at) or not post(run, q, True, at):
        raise ValueError("须同时有两份凭证")


def trial(folder: Path, schedule: Schedule) -> dict:
    with Challenge(folder, MANAGER) as run:
        pair = [open_question(run, n, 101) for n in (1, 2)]
        stamps = sorted((t, i) for i, t in enumerate(schedule) if t is not None)
        latest = 101
        for latest, i in stamps:
            post(run, pair[i // 2], bool(i % 2), latest)
            if run.handoff(3, GRANTS, latest):
                raise ValueError("不应在同秒展示主张")
        review = run.handoff(3, GRANTS, latest + 1)
        if review:
            if request(review)["missed"] != proposal(pair[0])["missed"]:
                raise ValueError("复核主张发生变化")
            finished(run, review, latest + 2)
            if run.sign(MANAGER, GRANTS, latest + 2):
                raise ValueError("不能在同秒签署")
        signed = run.sign(MANAGER, GRANTS, latest + 3)
        result = run.publish(GRANTS, 160)
        if signed != result.usable or len(result.facts) != (6 if signed else 0):
            raise ValueError("越权展示")
        if signed:
            for i, row in enumerate(result.facts):
                sig = WINDOWS[i].signal
                level = ceil(3 * Fraction(sum(sig.preceding), 5))
                if (row.sample, row.volume, row.minimum, row.gap) != (
                    WINDOWS[i].key,
                    sig.volume,
                    level,
                    max(0, level - sig.volume),
                ):
                    raise ValueError("独立复核不符")
        return dict(
            sealed=list(result.sealed),
            signed=result.signed_at,
            settled=result.calls.settled,
            pending=result.calls.sending,
            available=result.calls.available,
        )


def expected(s: Schedule) -> dict:
    def both(x: Time, y: Time):
        return None if x is None or y is None else max(x, y)

    a = both(s[0], s[1])
    c = both(s[2], s[3])
    last = both(a, c)
    reviewed = None if last is None else last + 2
    issued = 2 + int(last is not None)
    billed = int(s[1] is not None) + int(s[3] is not None) + int(last is not None)
    signed = None if last is None or last >= 157 else last + 3
    return dict(
        sealed=[a, c, reviewed],
        signed=signed,
        settled=billed,
        pending=issued - billed,
        available=15 - issued,
    )


def archive() -> dict:
    b, _ = evaluate(WINDOWS)
    d = replicate(WINDOWS)
    if b != d or (b.gross, b.cost, b.net, b.benchmark) != (560, 140, 420, 500):
        raise ValueError("六例复算不一致")
    samples = []
    for w in WINDOWS:
        sig = w.signal
        avg = Fraction(sum(sig.preceding), 5)
        if sig.volume < 2 * avg:
            raise ValueError("B 队筛选结果发生变化")
        samples.append(
            dict(
                sample=w.key,
                before=list(sig.preceding),
                volume=sig.volume,
                double=ceil(2 * avg),
                triple=ceil(3 * avg),
                gap=max(0, ceil(3 * avg) - sig.volume),
            )
        )
    events = Counter()
    details = []
    for clocks in product(TIMES, repeat=4):
        with TemporaryDirectory() as folder:
            actual = trial(Path(folder), clocks)
        if actual != expected(clocks):
            raise ValueError((clocks, actual))
        events["all"] += 1
        events["signed" if actual["signed"] else "late" if None not in clocks else "missing"] += 1
        if len(set(clocks)) == 1 or clocks[:3] == (154, 154, 156):
            details.append(dict(clocks=clocks, **actual))
    return dict(totals=dict(events), samples=samples, examples=details)


def render() -> str:
    return json.dumps(archive(), ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    value = render()
    if parser.parse_args().write:
        OUT.write_text(value, encoding="utf-8")
    elif OUT.read_text(encoding="utf-8") != value:
        raise SystemExit("请核对 C 队演练凭证")
    print(json.loads(value)["totals"])
