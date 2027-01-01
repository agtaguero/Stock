"""Q-CAP / 1. Optional pre-order tests only for isolated synthetic quarter ledgers."""

from dataclasses import dataclass
from enum import StrEnum

from .p2_cases import CAPITALS, TARGET_BP
from .p2_cohort import Activation, Channel, Plan, _advance, activate
from .p2_execution import LOT, MAXIMUM, Position, fees, lots_for


class Policy(StrEnum):
    KEEP = "keep"
    BLOCK = "block"
    TRIM = "trim"
    UPPER = "upper"


@dataclass(frozen=True, slots=True)
class Check:
    mark: int
    requested: int
    allowed: int
    proposed_cash: int
    proposed_holding: int
    final_cash: int
    final_holding: int

    @property
    def excess(self) -> bool:
        return over(self.proposed_cash, self.proposed_holding)


def over(cash: int, market: int) -> bool:
    return market * 100 > (cash + market) * 35


def before(capital: int, wallet: Position, limit: int, upper: int, policy: Policy) -> Check:
    """No tape, daily valuation, post-trade evidence or later plan in this signature."""
    if (
        type(capital) is not int
        or capital not in CAPITALS
        or type(policy) is not Policy
        or type(limit) is not int
        or type(upper) is not int
        or not 0 < limit <= upper <= MAXIMUM
    ):
        raise ValueError("unsupported buy stress test")
    budget = min(wallet.cash_fen, capital * 100 * TARGET_BP // 10_000)
    requested = lots_for(budget, limit)
    mark = upper if policy is Policy.UPPER else limit

    def levels(count: int) -> tuple[int, int]:
        gross = count * limit
        cash = wallet.cash_fen - gross - fees("buy", gross)
        holding = (wallet.shares + count) * mark
        if cash < 0 or cash + holding > MAXIMUM:
            raise ValueError("invalid projected balance")
        return cash, holding

    original = levels(requested)
    allowed = requested
    if policy is not Policy.KEEP and over(*original):
        allowed = 0
        if policy is not Policy.BLOCK:
            # Larger orders always leave less cash and increase the marked value.
            lo, hi = 0, requested // LOT
            while lo + 1 < hi:
                mid = (lo + hi) // 2
                if over(*levels(mid * LOT)):
                    hi = mid
                else:
                    lo = mid
            allowed = lo * LOT
    return Check(mark, requested, allowed, *original, *levels(allowed))


def trial(
    plans: tuple[Plan, ...],
    capital: int,
    wait: int,
    channel: Channel,
    policy: Policy,
) -> tuple[list[dict], list[list[int | str]]]:
    """Only the recipient is constrained. The source never sees the recipient's holdings."""
    if (
        type(capital) is not int
        or capital not in CAPITALS
        or not plans
        or type(policy) is not Policy
    ):
        raise ValueError("invalid trial")
    wallet = source = Position(plans[0].day, capital * 100)
    rows: list[dict] = []
    checks: list[list[int | str]] = []
    keys: set[str] = set()
    for plan in plans:
        if plan.key in keys or (rows and plan.day <= wallet.day):
            raise ValueError("duplicate or unordered signal")
        keys.add(plan.key)
        start = activate(plan, wait, channel)
        if wait:
            sent, source = _advance(source, plan, capital, Activation("ready", "team", 0))
            if sent["ordered"] is None:
                start = Activation("no_source_order")
        ceiling = None
        if start.reason == "ready" and plan.side == "buy":
            check = before(capital, wallet, plan.limit, plan.band[1], policy)
            ceiling = check.allowed
            checks.append(
                [
                    plan.key,
                    wallet.cash_fen,
                    wallet.shares,
                    plan.limit,
                    check.mark,
                    check.requested,
                    check.allowed,
                    check.proposed_cash,
                    check.proposed_holding,
                    check.final_cash,
                    check.final_holding,
                ]
            )
        row, wallet = _advance(wallet, plan, capital, start, buy_ceiling=ceiling)
        rows.append(row)
    return rows, checks
