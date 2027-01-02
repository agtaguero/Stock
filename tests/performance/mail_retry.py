"""Replay an explicit retry on the B-TEST journal and anonymous local peers."""

import argparse
import json
import os
from collections import Counter
from contextlib import ExitStack
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.delay import Confirmation
from services.following.p2_background import Permit
from services.following.p2_order_events import Update
from services.following.p2_queue import Handoff
from services.following.p2_receipt_pair import RetryPlan
from tests.performance.order_notices import at, online, prove, setup
from tests.performance.p2_wire import Behavior, dsn, round_trip
from tests.performance.receipt_pair import CUTS, ticket

OUTPUT = Path("docs/evidence/p2/mail-retry.json")
HISTORIES = ("once", "twice", "limit", "unknown", "accepted", "proof", "conflict")
MODES = (
    "closed",
    "window",
    "offline",
    "pending",
    "synced",
    "restart",
    "renew",
    "refollow",
    "copy",
    "expiry",
)
CUTS_S = (3, 7, 8, 9, 10, 11, 37, 38, 39, 246, 247, 954, 955, 956, 959, 960, 963)
ORDER = Update.ORDER


def require(ok: bool):
    if not ok:
        raise ValueError("邮件重试的已知记录、资格或去重异常")


def initial(run: RetryPlan, history: str, expiry: int | None) -> tuple[Handoff, Handoff]:
    setup(run)
    if expiry is not None:
        run.window(True, at(-79))
        require(run.permit("email", Permit.CONTINUE, at(-79), seconds=79 + expiry))
        run.window(False, at(-79))
    online(run, 0)
    phone, email = ticket(run, "phone"), ticket(run, "email")
    require(run.observe(round_trip(phone, sent=at(0)), at(0)))
    prove(run, phone, 1, 2)
    behavior: Behavior = "temporary"
    if history in ("unknown", "proof"):
        behavior = "disconnect"
    if history == "accepted":
        behavior = "accept"
    reply = round_trip(email, behavior, sent=at(0))
    require(run.observe(reply, at(3)) == (behavior != "disconnect"))
    require(not run.observe(reply, at(3)))
    if history in ("proof", "conflict"):
        require(not run.receive(email, dsn(email, at(2)), at(3)))
    count = {"twice": 2, "limit": 3}.get(history, 1)
    for when in (8, 38)[: count - 1]:
        extra = run.handoff(ORDER, "email", at(when), retry_of=email)
        if not extra:
            raise ValueError("未复现前次拒收")
        email = extra
        require(run.observe(round_trip(email, "temporary", sent=at(when)), at(when)))
    expected = history if history in ("conflict", "accepted", "proof", "unknown") else "failed"
    require(run.status(email, at({1: 3, 2: 8, 3: 38}[count])).state == expected)
    return phone, email


def context(stack: ExitStack, folder: Path, source: RetryPlan, mode: str, t: int) -> RetryPlan:
    when = at(t)
    if mode in ("restart", "renew", "copy"):
        if mode == "copy":
            folder = folder / "restored"
            folder.mkdir()
            source.restore(folder)
        resumed = stack.enter_context(RetryPlan(folder))
        resumed.begin(when)
        if mode == "renew":
            resumed.window(True, when)
            require(resumed.permit("email", Permit.CONTINUE, when))
            resumed.window(False, when)
        online(resumed, t)
        return resumed
    if mode == "window":
        source.window(True, when)
        require(source.permit("email", Permit.WINDOW, when))
        source.window(False, when)
    if mode in ("offline", "pending", "synced"):
        source.link(False, when)
        if mode != "offline":
            source.link(True, when)
        if mode == "synced":
            require(source.reconcile(when))
    if mode == "refollow":
        source.follow("email", False, when)
        source.follow("email", True, when)
        source.window(True, when)
        require(source.permit("email", Permit.CONTINUE, when))
        source.window(False, when)
        require(source.reconcile(when))
    return source


def earliest(history: str, mode: str) -> int:
    # Earlier attempts must be possible under the original grant. A permit
    # expiring at 8 or 38 cannot produce the assumed rejection at that instant.
    if history in ("twice", "limit"):
        return (8 if history == "twice" else 38) + int(mode == "expiry")
    return 3


def trial(folder: Path, history: str, mode: str, t: int):
    if (
        history not in HISTORIES
        or mode not in MODES
        or type(t) is not int
        or t < earliest(history, mode)
        or t > 963
    ):
        raise ValueError("未登记的前序或时刻")
    with ExitStack() as stack:
        source = stack.enter_context(RetryPlan(folder))
        phone, prior = initial(source, history, t if mode == "expiry" else None)
        run = context(stack, folder, source, mode, t)
        # A restored copy cannot address an attempt in another identity.
        for _ in range(2):
            require(
                run.handoff(ORDER, "phone", at(t), retry_of=None if mode == "copy" else phone)
                is None
            )
        retry = None if mode == "copy" else prior
        sent = run.handoff(ORDER, "email", at(t), retry_of=retry)
        require(run.handoff(ORDER, "email", at(t), retry_of=retry) is None)
        require(run.handoff(ORDER, "email", at(t)) is None)
        expected = (
            mode in ("closed", "synced", "renew")
            and ((history == "once" and t >= 8) or (history == "twice" and t >= 38))
            and t < 960
        )
        require((sent is not None) == expected)
        if sent:
            require(sent.attempt == prior.attempt + 1)
            require(run.observe(round_trip(sent, sent=at(t)), at(t)))
            prove(run, sent, t + 4, t + 5)
            require(run.proofs(at(t + 4))[1] is None)
        rows = run.history(ORDER)
        counts = Counter(r["channel"] for r in rows if r["number"] is not None)
        require(counts["phone"] == 1 and counts["email"] == prior.attempt + int(expected))
        confirmed = Confirmation(t + 4, t + 5) if expected and t + 4 < 960 else None
        require(run.proofs(at(1500)) == (Confirmation(1, 2), confirmed))
        prices = [
            [
                [
                    x.start_s,
                    x.quote.visible_s if x.quote else None,
                    x.quote.ask_fen if x.quote else None,
                    x.status,
                ]
                for x in run.review(at(1500), only=c)[1:]
            ]
            for c in CUTS
        ]
        return [
            counts["phone"],
            counts["email"],
            t if sent else None,
            t + 4 if sent else None,
            t + 5 if sent else None,
            confirmed is not None,
            prices,
        ]


def interrupted(folder, before):
    run = RetryPlan(folder)
    run.begin(at(8))
    run.window(True, at(8))
    require(run.permit("email", Permit.CONTINUE, at(8)))
    online(run, 8)
    # The initial failed email and phone receipt were committed by the parent.

    prior = Handoff(run._scope, ORDER, "email", 1)
    if before:

        def stop(sql):
            if sql.strip() == "COMMIT":
                os._exit(81)

        run._db.set_trace_callback(stop)
    require(run.handoff(ORDER, "email", at(8), retry_of=prior) is not None)
    os._exit(82)


def render():
    # Identical outcomes share one entry. Each input still indexes a complete result.
    cases, outcomes = [], []
    for history, mode, t in product(HISTORIES, MODES, CUTS_S):
        if t < earliest(history, mode):
            continue
        with TemporaryDirectory() as tmp:
            record = trial(Path(tmp), history, mode, t)
        if record not in outcomes:
            outcomes.append(record)
        cases.append([history, mode, t, outcomes.index(record)])
    return (
        json.dumps(
            dict(version="B-RETRY/1", cases=cases, outcomes=outcomes),
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n"
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    args = cli.parse_args()
    result = render()
    if args.write:
        OUTPUT.write_text(result, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != result:
        raise SystemExit("邮件重试对照与登记结果不符")
    dataset = json.loads(result)
    print(
        Counter(
            "usable" if row[5] else "history" if row[2] is not None else "stopped"
            for *_, index in dataset["cases"]
            for row in [dataset["outcomes"][index]]
        )
    )
