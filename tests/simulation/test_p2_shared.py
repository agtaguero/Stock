"""Rebuild cash and stock from fills, without calling the reservation logic."""

import json
from collections import Counter
from itertools import product

import pytest

from services.simulation.p2_execution import fees
from services.simulation.p2_shared import (
    CLOSE,
    OPEN,
    PLANS,
    TAPE,
    chronological,
    inputs,
    replay,
    validate_tape,
)
from tests.performance.p2_shared import INPUT, REPORT, cases, run


def test_exhaustive_fixture_and_registered_outputs():
    result = run()
    assert json.loads(INPUT.read_text()) == json.loads(json.dumps(inputs()))
    assert json.loads(REPORT.read_text()) == result
    assert len(result["cases"]) == 52 and result["changed"] == 8
    assert result["totals"] == [
        {"total": 1822, "cash": 28, "shares": 12, "filled": 197, "pending": 12800},
        {"total": 1806, "cash": 28, "shares": 12, "filled": 197, "pending": 6400},
    ]
    for pair in result["cases"]:
        changed = pair["minutes"] == 1 and pair["via"] != "email"
        assert (pair["difference"] < 0) == changed
        assert changed or pair["difference"] == 0


@pytest.mark.parametrize(("case", "tie"), tuple(product(cases(), ("A1", "B1"))))
def test_no_double_spend_of_funds_shares_fees_or_prints(case, tie):
    capital, delay, via = case
    data = replay(capital, delay, via, tie)
    start = capital * 100
    cash = start // 5
    qty = [start * w // 100_000 for w in OPEN]
    today = [0] * 4
    orders = {o["key"]: o for o in data["orders"]}
    granted = set()
    stopped = set()
    pending = set()
    fills = Counter()
    cost = Counter()
    gross = Counter()
    seen = set()
    assert len(orders) == 7
    assert len([r for r in data["rows"] if r["kind"] == "apply"]) == 7
    at = -1
    for row in data["rows"]:
        assert row["at"] >= at
        at = row["at"]
        kind, key = row["kind"], row["key"]
        if kind == "apply" and row["state"] == "accepted":
            assert key not in granted
            granted.add(key)
        if kind == "cancel":
            assert at == 180 and key in granted
            pending.add(key)
        if kind == "release":
            assert key in granted and key not in stopped
            stopped.add(key)
            assert orders[key]["size"] - fills[key] == orders[key]["released"] > 0
        if kind == "print":
            seq = int(key)
            sym, event, known, price, volume = TAPE[seq - 1]
            assert known == at
            if seq in seen:
                assert seq == 11 and not row["trades"] and row["state"] == "duplicate"
            seen.add(seq)
            assert sum(trade[1] for trade in row["trades"]) <= volume // 1000 * 100
            for identity, n, px, charge in row["trades"]:
                order = orders[identity]
                plan = next(o for o in PLANS if o.key == identity)
                assert identity in granted - stopped and sym == identity[0]
                assert event > order["at"] and event <= at < plan.stop(delay)
                assert at - event <= 5 and seq != 15 and n % 100 == 0 and n > 0
                buy = plan.side == "buy"
                sign = 1 if buy else -1
                assert px == price + sign and px * sign <= plan.limit * sign
                fills[identity] += n
                gross[identity] += n * px
                cost[identity] += charge
                assert cost[identity] == fees(plan.side, gross[identity])
                cash -= sign * n * px + charge
                qty[plan.stock] += sign * n
                if buy:
                    today[plan.stock] += n
        else:
            assert not row["trades"]
        held = 0
        blocked = [0] * 4
        for plan, rest in zip(PLANS, row["remaining"], strict=True):
            k = plan.key
            assert rest == (orders[k]["size"] - fills[k] if k in granted - stopped else 0)
            assert rest >= 0
            if plan.side == "sell":
                blocked[plan.stock] += rest
            elif rest:
                maximum = rest * plan.limit
                held += maximum + fees("buy", gross[k] + maximum) - cost[k]
        assert row["money"] == [cash, held, cash - held, sum(cost.values())]
        assert cash >= held >= 0
        for i, position in enumerate(row["stocks"]):
            assert position == [qty[i], today[i], blocked[i], qty[i] - today[i] - blocked[i]]
            assert min(position) >= 0
    assert seen == set(range(1, 24))
    assert held == 0 and sum(blocked) == 0
    assert data["nextDay"] == qty
    assert data["extra"] == (qty[0] - today[0] >= 100)
    assert data["fees"] == sum(cost.values())
    assert data["profit"] == cash + sum(n * p for n, p in zip(qty, CLOSE, strict=True)) - start
    for k, info in orders.items():
        assert info["filled"] == fills[k]
        assert info["notional"] == gross[k]
        assert info["fees"] == cost[k]
        assert info["pending"] == 0 or k in pending
        assert info["filled"] + info["released"] == (info["size"] if k in granted else 0)


def test_cash_and_sale_after_the_cancel_message_and_before_ack():
    a, b = (replay(200000, 1, "both", k) for k in ("A1", "B1"))
    assert a["profit"] - b["profit"] == 31093
    first = a["orders"][2]
    assert (first["size"], first["filled"], first["released"], first["pending"]) == (
        2900,
        1000,
        1900,
        800,
    )
    assert a["orders"][1]["pending"] == 500
    assert a["orders"][4]["outcome"] == "shares"
    assert a["orders"][5]["outcome"] == "cash"
    assert b["orders"][2]["outcome"] == "cash" and b["orders"][3]["outcome"] == "complete"
    opening = next(s for s in a["rows"] if s["key"] == "A1")
    assert opening["money"] == [4000000, 2958917, 1041083, 0]
    release = [s for s in a["rows"] if s["at"] == 370]
    assert [e["key"] for e in release] == ["C2", "A1", "12"]
    assert release[0]["money"][1] == 1938401
    assert release[1]["money"] == [3495636, 0, 3495636, 1264]
    assert release[2]["trades"] == []
    assert a["rows"][-1]["stocks"][0] == [1000, 1000, 0, 0]
    assert not a["extra"] and a["nextDay"][0] == 1000


def test_no_invented_receipt_or_early_release():
    mail = replay(100000, 1, "email", "B1")
    assert mail["orders"][2]["outcome"] == "expired"
    assert mail["orders"][5]["outcome"] == "unconfirmed"
    phone = replay(100000, 1, "phone", "A1")
    assert phone["orders"][-1]["outcome"] == "failed"
    assert phone["orders"][-1]["at"] == 911 and phone["extra"]
    assert phone["orders"][3]["at"] == 160
    assert replay(100000, 1, "both", "A1")["orders"][3]["via"] == "both"


def test_split_and_round_fees_once_on_cumulative_amount():
    day = replay(200000, 5, "both", "A1")
    split = [r for r in day["rows"] if len(r["trades"]) > 1]
    assert split
    assert [p[0] for p in split[0]["trades"]] == ["C3", "C1"]
    after = [r for r in day["rows"] if r["key"] == "11"]
    assert after[0]["stocks"] == after[1]["stocks"]
    assert after[0]["money"] == after[1]["money"]


@pytest.mark.parametrize(
    "kind", ["missing", "conflict", "stock", "out_of_order", "extra", "other", "float"]
)
def test_only_predeclared_sequence_can_be_replayed(kind):
    rows = list(chronological())
    if kind == "missing":
        rows.pop(11)
    elif kind == "conflict":
        rows[11] = (11, (*TAPE[10][:-1], 8000))
    elif kind == "stock":
        rows[0] = (1, ("A", *TAPE[0][1:]))
    elif kind == "out_of_order":
        rows[12], rows[13] = rows[13], rows[12]
    elif kind == "extra":
        rows.append(rows[-1])
    elif kind == "other":
        rows[11] = rows[12]
    else:
        rows[0] = (1, (*TAPE[0][:-1], 120000.0))
    with pytest.raises(ValueError):
        validate_tape(tuple(rows))


@pytest.mark.parametrize(
    "args",
    [
        (200000, True, "both", "A1"),
        (200000, 0, "phone", "A1"),
        (1000, 1, "phone", "A1"),
        (200000.0, 1, "both", "A1"),
        (200000, 1, "sms", "A1"),
        (200000, 5, "email", "A2"),
    ],
)
def test_unknown_scenario_is_not_a_simulated_order(args):
    with pytest.raises(ValueError):
        replay(*args)
