"""Cross B-PAIR relative clocks with an independent, one-print SIM-RULES exercise."""

import argparse
import base64
import hashlib
import json
from collections import Counter
from dataclasses import replace
from datetime import timedelta
from itertools import product
from pathlib import Path

from services.simulation.p2_cases import BUY_DAY, clock, observation, scenario
from services.simulation.p2_execution import Position, simulate
from tests.performance import receipt_pair
from tests.performance.offline_page import with_data

PAGE = Path(__file__).resolve().parents[2] / "docs/evidence/p2/receipt-window.html"
EVENTS = (75, 101, 311, 341, 911, 941, 1495, 1499)
AGES = (0, 1_000_000, 4_999_999, 5_000_000, 5_000_001, 60_000_000)
KINDS = ("print", "snapshot", "daily", "unknown", "halted", "thin", "limit")
CONDITIONS = tuple(product(EVENTS, AGES, KINDS))
CODES = (
    "unproved",
    "expired_plan",
    "not_after_activation",
    "expired",
    "insufficient_evidence",
    "stale",
    "unknown",
    "halted",
    "no_lot",
    "outside_limit",
    "filled",
)


def one(start: int | None, event: int, age_us: int, kind: str) -> str:
    """Keep the synthetic account, plan and evidence separate in every scenario."""
    if start is None:
        return "unproved"
    if start >= 1500:
        return "expired_plan"
    price = 2050 if kind == "limit" else 2046
    volume = 999 if kind == "thin" else 1000
    if kind in ("snapshot", "daily"):
        volume = 0
    base = observation(
        BUY_DAY,
        1,
        event,
        price,
        volume,
        status="unknown" if kind == "unknown" else "halted" if kind == "halted" else "trading",
        evidence="daily" if kind == "daily" else "snapshot" if kind == "snapshot" else "print",
    )
    available = clock(BUY_DAY, event) + timedelta(microseconds=age_us)
    record = replace(
        base, published=available, received=available, checked=available, matched=available
    )
    plan = scenario(BUY_DAY, "buy", 100, start_s=start)
    outcome = simulate(Position(BUY_DAY, 10_000_000), plan, (record,))
    (step,) = (step for step in outcome.steps if step.sequence == 1)
    filled = step.reason == "filled"
    expected = (
        ("complete", 100, 0, 204_700, 502, 9_794_798, 100, 0, 2047)
        if filled
        else ("unfilled", 0, 100, 0, 0, 10_000_000, 0, 0, None)
    )
    actual = (
        outcome.reason,
        outcome.filled,
        outcome.cancelled,
        outcome.notional_fen,
        outcome.fees_fen,
        outcome.end.cash_fen,
        outcome.end.shares,
        outcome.end.sellable,
        step.price_fen,
    )
    if actual != expected or outcome.steps[-1].frozen_fen or outcome.steps[-1].remaining:
        raise ValueError("资金、持仓或截止释放不符")
    return step.reason


def report() -> dict:
    # Rebuild and verify the input journal. Do not read any user's saved profile.
    raw = receipt_pair.render()
    if (PAGE.parent / receipt_pair.OUTPUT.name).read_bytes() != raw.encode():
        raise ValueError("回执与已经登记的离线样例不一致")
    replay = json.loads(raw)
    orders, starts = [], Counter()
    for run in replay["orders"]:
        order = [receipt_pair.CHOICES.index(part) for part in run["order"]]
        cuts = []
        for view in run["steps"]:
            channels = []
            for channel in view["results"]:
                row = [result[0] for result in channel]
                starts.update(row)
                channels.append(row)
            cuts.append(channels)
        orders.append(dict(order=order, cuts=cuts))
    grid = []
    counts = Counter()
    for start, weight in starts.items():
        outcomes = [one(start, *c) for c in CONDITIONS]
        grid.append([start, [CODES.index(reason) for reason in outcomes]])
        for reason, n in Counter(outcomes).items():
            counts[reason] += n * weight
    return dict(
        slots=replay["slots"],
        orders=orders,
        events=EVENTS,
        ages=AGES,
        kinds=KINDS,
        codes=CODES,
        grid=grid,
        counts=[counts[reason] for reason in CODES],
    )


def render(data: dict) -> str:
    page = with_data(Path(__file__).with_name("receipt-window.html"), "__WINDOW_DATA__", data)
    style = page.split("<style>")[1].split("</style>")[0]
    if page.count("__STYLE_HASH__") != 1 or page.count("<style>") != 1:
        raise ValueError("样式模板缺失或重复")
    digest = base64.b64encode(hashlib.sha256(style.encode()).digest()).decode()
    return page.replace("__STYLE_HASH__", digest)


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true")
    data = report()
    body = render(data).encode()
    if cli.parse_args().write:
        PAGE.write_bytes(body)
    if PAGE.read_bytes() != body:
        raise SystemExit("离线逐笔复核和登记结果不同")
    print(sum(data["counts"]), dict(zip(CODES, data["counts"], strict=True)))


if __name__ == "__main__":
    main()
