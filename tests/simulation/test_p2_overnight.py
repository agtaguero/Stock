"""Reconstruct the two synthetic orders at each clock without reusing the executor."""

from dataclasses import replace
from itertools import product

import pytest

from services.following.p2_batches import (
    BUY,
    GAP,
    SELL,
    Decision,
    RollMessage,
    Update,
    batches,
    decide,
)
from services.foundation.rehearsal import second
from services.simulation.p2_execution import fees
from services.simulation.p2_overnight import observe, team
from services.simulation.p2_shared import replay
from tests.performance.p2_overnight import LINKS, TIES
from tests.performance.p2_shared import cases


@pytest.mark.parametrize(("cfg", "tie"), list(product(cases(), TIES)))
def test_all_clocks_have_no_backdated_cash_position_or_fee(cfg, tie):
    before = replay(*cfg, tie)["rows"][-2]
    source, notices = team(cfg[0], tie)
    for link, renewed in LINKS:
        r = observe(*cfg, tie, link, renewed)
        assert r.opening.cash == before["money"][0] == before["money"][2]
        assert r.opening.past_fees == before["money"][3]
        assert r.overnight[:-1] == r.opening.original == tuple(item[0] for item in before["stocks"])
        assert r.overnight[-1] == r.first.filled
        assert r.first.end.sellable == 0
        assert r.second.end.shares == r.second.end.sellable == r.first.filled - r.second.filled
        assert cfg[1] or r == source
        assert team(cfg[0], tie)[1] == notices
        cash = r.opening.cash
        for side, p, stop in (("buy", r.first, 135), ("sell", r.second, 1500)):
            buy = side == "buy"
            assert p.filled == sum(f.quantity for f in p.ticks)
            assert p.gross == sum(f.quantity * f.price for f in p.ticks)
            assert p.fees == sum(f.fee for f in p.ticks) == fees(side, p.gross)
            assert p.pending == sum(f.quantity for f in p.ticks if buy and f.available >= 90)
            if not p.ledger:
                assert p.filled == p.released == p.fees == 0 and p.result in (
                    "no_notice",
                    "expired",
                    "unknown",
                    "insufficient_sellable",
                    "insufficient_cash",
                )
                assert p.end.cash_fen == cash
                continue
            assert p.requested == p.filled + p.released
            at = p.decision.at
            assert p.decision.reason == "ready" and 0 <= at < (90 if buy else 361)
            assert p.ledger[0][0:2] == (at, "reserved") and p.ledger[-1][0] == stop
            gross = charged = total = 0
            for stamp, kind, balance, held, sellable, locked, remaining in p.ledger:
                assert at <= stamp <= stop
                at = stamp
                if kind == "filled":
                    f = p.ticks[total // 100]
                    assert stamp == f.available and stamp - 1 > p.decision.at
                    assert f.available < stop and f.quantity == 100
                    gross += f.quantity * f.price
                    charged += f.fee
                    total += f.quantity
                assert cash + (gross if not buy else -gross) - charged == balance
                assert fees(side, gross) == charged
                assert remaining == (p.requested - total if at < stop else 0)
                assert 0 <= held <= balance and 0 <= locked and sellable >= 0
                if buy:
                    cost = 1010 * remaining
                    assert held == cost + fees("buy", gross + cost) - charged
                    assert sellable == locked == 0
                else:
                    assert (
                        locked == remaining
                        and sellable + locked == r.first.filled - total
                        and not held
                    )
            cash = balance
            assert cash == p.end.cash_fen


@pytest.mark.parametrize(
    "capital,size", [(100000, 400), (200000, 900), (300000, 1400), (1000000, 4900)]
)
def test_merge_window_uses_only_progress_already_visible(capital, size):
    r, events = team(capital, "A1")
    assert r.first.requested == size and r.report()["contribution"] == -907
    assert r.first.filled == 400 and r.first.pending == 100 and r.second.filled == 200
    assert [x.used for x in events] == [0, 2, 3, 4, 0, 1, 2]
    assert [x.position for x in events] == [0, 200, 300, 400, 400, 300, 200]
    assert [x.change for x in events] == [
        "unchanged",
        "open",
        "increase",
        "increase",
        "unchanged",
        "decrease",
        "decrease",
    ]
    assert events[3].state == (Update.FINISHED if size == 400 else Update.CANCELLED)
    assert events[3].released == size - 400
    assert events[3].average4 == 100250
    assert [(x.key, x.start, x.until) for x in events] == [
        (x.value, second(x.start) - second(BUY), second(x.end) - second(BUY)) for x in RollMessage
    ]
    assert second(SELL) - second(BUY) == GAP == 326160
    for index, x in enumerate(events):
        p = r.first if index < 4 else r.second
        seen = [f for f in p.ticks if f.available + (GAP if index >= 4 else 0) <= x.start]
        assert x.used == len(seen)
        assert x.shares == sum(f.quantity for f in seen)
        assert x.shares + x.remaining + x.released == p.requested
        assert not any(t in x.preview() for t in ("股", "元", "价", "现金", "仓", "戊"))
        if x.state != Update.ORDER:
            with pytest.raises(ValueError):
                decide(x, "open", "both", "phone", 1)
    with pytest.raises(ValueError):
        batches("E1", size, 0, (*r.first.ticks, r.first.ticks[-1]))
    altered = (*r.first.ticks[:-1], replace(r.first.ticks[-1], price=995))
    assert batches("E1", size, 0, altered)[:3] == events[:3]


def test_just_before_same_second_and_hidden_progress():
    def check(link, channel="both", mask="both"):
        return observe(200000, 1, channel, "A1", link, mask)

    opened = check("open")
    assert opened.first.filled == opened.second.filled == 200
    assert opened.report()["contribution"] == -505
    assert [f.available for f in opened.first.ticks] == [81, 107]
    assert [f.available for f in opened.second.ticks] == [81, 361]
    assert check("open", mask="none").second.result == "no_notice"
    assert check("open", mask="email").second.filled == 100
    before = check("just")
    assert (
        before.first.filled == before.first.pending == 100
        and before.second.result == "insufficient_sellable"
    )
    assert before.first.decision == Decision("ready", "phone", 89)
    assert before.report()["contribution"] == -901
    assert check("exact").first.decision == Decision("expired", "phone", 90)
    assert check("changed").first.decision == Decision("no_notice", None, None)
    assert check("late").first.decision == Decision("expired", "phone", 90)
    assert check("late").second.decision == Decision("expired", "phone", 361)
    assert check("no_phone").first.decision == Decision("expired", "email", 100)
    assert check("no_phone", "phone").first.decision == Decision("unknown", None, None)
    assert check("holiday").first.result == "no_notice"
    assert check("holiday").second.result == "insufficient_sellable"
    assert check("stale").second.result == "no_notice"


@pytest.mark.parametrize(
    ("i", "bad"),
    [(0, True), (0, 100000.0), (1, False), (1, 2), (2, "sms"), (3, "C1"), (4, ""), (5, "all")],
)
def test_only_pre_registered_paths(i, bad):
    args = [200000, 1, "both", "A1", "open", "both"]
    args[i] = bad
    with pytest.raises(ValueError):
        observe(*args)
