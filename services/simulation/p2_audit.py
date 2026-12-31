"""D review of SIM-RULES. No calls to the fill engine, fee calculator or reminder code.

The admissible prints and counterexamples are hand-listed for this one locked
exercise. A new tape requires a new review. It is not a second trading engine.
"""

from decimal import ROUND_HALF_UP, Decimal

_BUY = (
    (1, 0, "not_after_activation"),
    (2, 1, "filled"),
    (2, 1, "duplicate"),
    (3, 69, "insufficient_evidence"),
    (4, 70, "insufficient_evidence"),
    (5, 71, "halted"),
    (6, 72, "outside_limit"),
    (7, 75, "filled"),
    (8, 311, "no_lot"),
    (9, 911, "insufficient_evidence"),
    (10, 920, "stale"),
    (0, 1500, "released"),
    (11, 1499, "expired"),
)
_SELL = (
    (1, 1, "filled"),
    (2, 75, "filled"),
    (3, 311, "insufficient_evidence"),
    (4, 911, "outside_limit"),
    (5, 920, "locked_down"),
    (0, 1500, "released"),
)
_CONFIRMED = {"both": 10, "email": 40, "unknown": None}
_PRINTS = {
    ("buy", 2): (300, 2040),
    ("buy", 7): (400, 2047),
    ("sell", 1): (200, 2070),
    ("sell", 2): (200, 2060),
}


def _cost(amount: int, *, selling: bool = False) -> int:
    if not amount:
        return 0

    def rounded(rate: str) -> int:
        return int((Decimal(amount) * Decimal(rate)).quantize(Decimal(1), rounding=ROUND_HALF_UP))

    return max(500, rounded("0.0003")) + rounded("0.00001") + (rounded("0.0005") if selling else 0)


def _leg(side: str, cash: int, target: int, activation: int) -> dict:
    buying = side == "buy"
    filled = amount = 0
    released = False
    steps = []
    tape = _BUY if buying else _SELL
    for seq, time, decision in ((0, 0, "reserved"), *tape):
        previous = _cost(amount, selling=not buying)
        size, price = 0, None
        if decision == "released":
            released = True
        elif decision not in ("duplicate", "reserved", "expired"):
            if filled == target:
                decision = "complete"
            elif time <= activation:
                decision = "not_after_activation"
            elif decision == "filled":
                qty, price = _PRINTS[side, seq]
                size = min(qty, target - filled)
                filled += size
                amount += size * price
        fee = _cost(amount, selling=not buying)
        balance = cash + (-amount if buying else amount) - fee
        rest = 0 if released else target - filled
        held = rest * 2050 + _cost(amount + rest * 2050) - fee if buying else 0
        steps.append(
            {
                "sequence": seq,
                "reason": decision,
                "filled": size,
                "price_fen": price,
                "fee_fen": fee - previous,
                "cash_fen": balance,
                "free_fen": balance - held,
                "frozen_fen": held,
                "sellable": 0 if buying else target - filled - rest,
                "frozen_shares": 0 if buying else rest,
                "remaining": rest,
            }
        )
    shares = filled if buying else target - filled
    end_cash = steps[-1]["cash_fen"]
    return {
        "status": "complete" if filled == target else "partial" if filled else "unfilled",
        "filled": filled,
        "cancelled": target - filled,
        "notionalFen": amount,
        "feesFen": _cost(amount, selling=not buying),
        "cashFen": end_cash,
        "shares": shares,
        "sellable": 0 if buying else shares,
        "navFen": None if shares else end_cash,
        "steps": steps,
    }


def _expect(value: object, reference: object) -> None:
    def fail() -> None:
        raise ValueError("D 复核发现模拟记录不符")

    if type(value) is not type(reference):
        fail()
    if isinstance(value, dict) and isinstance(reference, dict):
        if value.keys() != reference.keys():
            fail()
        for key in reference:
            _expect(value[key], reference[key])
    elif isinstance(value, list) and isinstance(reference, list):
        if len(value) != len(reference):
            fail()
        for row, ref in zip(value, reference, strict=True):
            _expect(row, ref)
    elif value != reference:
        fail()


def review(capital: int, channel: str, results: list[dict]) -> None:
    """Check the entire trace, including non-trades and the two fee holds."""
    if (
        type(capital) is not int
        or capital not in (100_000, 200_000, 300_000, 1_000_000)
        or channel not in _CONFIRMED
    ):
        raise ValueError("D 复核范围外")
    budget = capital * 15
    size = 0
    while (total := (size + 100) * 2050) + _cost(total) <= budget:
        size += 100
    receipt = _CONFIRMED[channel]
    rows = []
    for minute in (0, 1, 5, 15, 30):
        delay = 0 if not minute else None if receipt is None else receipt + minute * 60
        buy = sell = None
        status = "unconfirmed" if delay is None else "expired"
        if delay is not None and delay < 1500:
            buy = _leg("buy", capital * 100, size, delay)
            status = buy["status"]
            if buy["filled"]:
                sell = _leg("sell", buy["cashFen"], buy["filled"], delay)
        rows.append(
            {
                "label": f"+{minute} 分钟" if minute else "零延迟",
                "startSeconds": delay,
                "budgetFen": budget,
                "target": size,
                "buyStatus": status,
                "sellStatus": sell["status"] if sell else "no_position",
                "buy": buy,
                "sell": sell,
            }
        )
    _expect(results, rows)
