"""Compare a durable two-day book with independent counted cases. All events are synthetic."""

import argparse
import json
import os
from collections import Counter
from itertools import product
from multiprocessing import get_context
from pathlib import Path
from tempfile import TemporaryDirectory

from services.research.p2_cloud_boundaries import (
    CAP,
    MIDNIGHT,
    POLICIES,
    USE,
    Balance,
    Bill,
    BoundaryStudy,
    Policy,
    c_refused,
)
from services.research.p2_reservations import PROVIDERS, Reading, Ticket
from tests.performance.p2_reconcile import reply

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/cloud-boundaries.json"
TIMES = ("early", "before", "after", "late", "missing")
type Timing = tuple[str, str, str]
type Batch = tuple[Bill, ...]
EXIT = 74


def _check(condition: bool) -> None:
    if not condition:
        raise ValueError("跨月冻结样例不符合独立复算")


def _bill(ticket: Ticket, fen: int) -> Bill:
    return Bill(
        Reading(ticket, 81 if ticket.number % 2 else 82, 1 if ticket.number % 2 else 2), fen
    )


def _deliver(run: BoundaryStudy, bills: Batch, times: Timing, key: str, when: int):
    for bill, time in zip(bills, times, strict=True):
        if time == key:
            _check(run.meter(bill, when) == "recorded")
            _check(run.meter(bill, when) == "duplicate")


def prepare(run: BoundaryStudy, times: Timing) -> Batch:
    if type(times) is not tuple or len(times) != 3 or any(t not in TIMES for t in times):
        raise ValueError("缺少登记的三岗计量时点")
    t = MIDNIGHT - 12
    for provider, cost in zip(PROVIDERS, (0, 30, 20), strict=True):
        ticket = run.issue(provider, "tool", t)
        if ticket is None:
            raise ValueError("缺少工具交接")
        _check(run.receive(ticket, [reply(provider, "tool")], t) == "recorded")
        _check(not run.tool(provider, t))
        _check(run.meter(_bill(ticket, cost), t) == "recorded")
        _check(run.tool(provider, t))
    t = MIDNIGHT - 6
    final = []
    for provider, cost in zip(PROVIDERS, (0, 120, 90), strict=True):
        ticket = run.issue(provider, "verdict", t)
        if ticket is None:
            raise ValueError("续问前置条件未满足")
        _check(run.issue(provider, "verdict", t) is None)
        final.append(_bill(ticket, cost))
    bills = tuple(final)
    for bill in bills:
        ticket = bill.reading.ticket
        data = reply(ticket.scope.provider, "verdict")
        _check(run.receive(ticket, [data[:3], data[3:]], MIDNIGHT - 4) == "recorded")
    _deliver(run, bills, times, "early", MIDNIGHT - 1)
    _deliver(run, bills, times, "before", MIDNIGHT)
    return bills


def _interrupt(folder: Path, policy: Policy, times: Timing, pipe) -> None:
    study = BoundaryStudy(folder, policy)
    pipe.send(prepare(study, times))
    pipe.close()
    os._exit(EXIT)  # Intentionally skip the SQLite context manager in this disposable child.


def _forced(folder: Path, policy: Policy, times: Timing) -> Batch:
    ctx = get_context("spawn")
    r, w = ctx.Pipe(duplex=False)
    with r, w:
        child = ctx.Process(target=_interrupt, args=(folder, policy, times, w))
        child.start()
        w.close()
        try:
            child.join(30)
            if child.exitcode != EXIT or not r.poll(2):
                raise RuntimeError("强退样例未到预期中断点")
            return r.recv()
        finally:
            if child.is_alive():
                child.terminate()
                child.join()
            child.close()


def _snapshot(balance: Balance) -> dict:
    _check((balance.b_calls, balance.d_calls, balance.new_calls) == (4, 2, 0))
    _check(balance.january == balance.excess == 0)
    return dict(
        decFen=balance.december,
        heldFen=balance.held,
        freeFen=balance.remaining,
        pending=balance.seats,
        heldUnits=balance.units,
        weekUnits=balance.settled_units,
    )


def run_case(folder: Path, times: Timing, policy: Policy, *, forced: bool = False) -> dict:
    if forced:
        bills = _forced(folder, policy, times)
    else:
        with BoundaryStudy(folder, policy) as stage:
            bills = prepare(stage, times)
    with BoundaryStudy(folder, policy) as run:
        run.recover(MIDNIGHT)
        handover = _snapshot(run.balance(MIDNIGHT))
        _deliver(run, bills, times, "after", MIDNIGHT)
        run.recheck()
        result = run.review()
        at_use = _snapshot(run.balance(USE))
        _deliver(run, bills, times, "late", USE + 1)
        end = _snapshot(run.balance(USE + 1))
    with BoundaryStudy(folder, policy) as check:
        for t, bill in zip(times, bills, strict=True):
            if t != "missing":
                _check(check.meter(bill, USE + 2) == "duplicate")
        _check(end == _snapshot(check.balance(USE + 2)))
        _check(result == check.decision(USE + 2))
    return dict(
        snapshots=[handover, at_use, end],
        access=[result.analyst, result.counter, result.manager, result.independent],
    )


def reference(times: Timing, policy: Policy) -> dict:
    """Independent sums on three lists of pending jobs. No SQLite, routing or service constants."""
    prior = {"early", "before"}
    checkpoints = []
    for accepted in (prior, prior | {"after"}, prior | {"after", "late"}):
        missing = [i for i, time in enumerate(times) if time not in accepted]
        held = sum((0, 200, 150)[i] for i in missing)
        settled = 260 - sum((0, 120, 90)[i] for i in missing)
        checkpoints.append(
            dict(
                decFen=settled,
                heldFen=held,
                freeFen=500 - held,
                pending=len(missing),
                heldUnits=2 * len(missing),
                weekUnits=9 - 2 * len(missing),
            )
        )
    analyst = times[0] in prior and policy in ("valid", "expired")
    counter = times[1] in prior and policy != "stopped"
    independent = times[2] in prior and policy in ("valid", "revoked")
    return dict(snapshots=checkpoints, access=[analyst, counter, analyst and counter, independent])


def matrix() -> dict:
    _check(CAP == 500 and c_refused())
    _check(POLICIES == ("valid", "revoked", "expired", "stopped"))
    unique = []
    cases = []
    totals = Counter()
    for times in product(TIMES, repeat=3):
        views = []
        by_policy = {}
        for policy in POLICIES:
            with TemporaryDirectory() as folder:
                obs = run_case(Path(folder), times, policy)
            _check(obs == reference(times, policy))
            positions = []
            for snapshot in obs["snapshots"]:
                if snapshot not in unique:
                    unique.append(snapshot)
                positions.append(unique.index(snapshot))
            if not views:
                views = positions
            _check(positions == views)
            access = obs["access"]
            by_policy[policy] = access
            totals.update(
                dict(
                    cases=1,
                    manager=int(access[2]),
                    independent=int(access[3]),
                    both=int(access[2] and access[3]),
                )
            )
        cases.append(dict(times=list(times), balances=views, access=by_policy))
    _check(totals == {"cases": 500, "manager": 40, "independent": 100, "both": 8})
    return dict(
        capFen=CAP,
        calls=dict(oldB=4, oldD=2, new=0),
        janFen=0,
        cDenied=True,
        localFallback=False,
        externalRequests=0,
        spentFen=0,
        orders=0,
        totals=dict(totals),
        balances=unique,
        cases=cases,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    result = matrix()
    for t, p in (
        (("before", "before", "before"), "valid"),
        (("after", "late", "missing"), "valid"),
        (("early", "missing", "after"), "revoked"),
        (("early", "before", "before"), "expired"),
        (("late", "late", "late"), "stopped"),
    ):
        with TemporaryDirectory() as folder:
            _check(run_case(Path(folder), t, p, forced=True) == reference(t, p))
    text = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"
    if args.write:
        OUT.write_text(text, encoding="utf-8")
    _check(OUT.read_text(encoding="utf-8") == text)
    print("500 组跨年独立核算，另验 5 处强退，归档一致", result["totals"])
