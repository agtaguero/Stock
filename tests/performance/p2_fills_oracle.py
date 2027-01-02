"""A synthetic independent Decimal check for the single personal order editor."""

import json
import random
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

ORIGIN = datetime(2027, 1, 4, 9, 30)
CENT = Decimal("0.01")


def exercise(n: int, variant: int) -> dict[str, object]:
    rnd = random.Random(1009 * n + variant)
    # Reserve at least one share for every remaining line. Alternate partial
    # and complete cases, including the last cent and the full quantity limit.
    total = [n, 100, 500, 1_000_000, 999_999][variant // 2]
    ordered = total if variant % 2 == 0 else min(1_000_000, total + 1)
    total = ordered - variant % 2
    parts = [0, *sorted(rnd.sample(range(1, total), n - 1)), total]
    fees = [None, 0, 1, 509, 999_999_999][(variant + n) % 5]
    start = rnd.randrange(48600 - n)
    if variant == 0:
        start = 0
    if variant == 9:
        start = 48600 - n
    rows = []
    gross = Decimal(0)
    for i, (left, right) in enumerate(zip(parts, parts[1:], strict=False)):
        when = ORIGIN + timedelta(seconds=start + i + 1)
        cents = {0: 10, 6: 1_000_000}.get(variant, rnd.randint(10, 1_000_000))
        unit = Decimal(cents) * CENT
        rows.append(
            {
                "time": when.strftime("%H%M%S" if i % 2 else "%H:%M:%S"),
                "shares": str(right - left),
                "price": str(unit),
            }
        )
        gross += unit * (right - left)
    mean = (gross / total).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    return {
        "decision": (ORIGIN + timedelta(seconds=start)).strftime("%H:%M:%S"),
        "ordered": str(ordered),
        "fee": "" if fees is None else str(Decimal(fees) * CENT),
        "rows": rows,
        "expected": {
            "amount": int(gross / CENT),
            "filled": total,
            "averageMilli": int(mean * 1000),
            "state": "partial" if total < ordered else "complete",
            "fee": fees,
        },
    }


if __name__ == "__main__":
    print(json.dumps([exercise(n, v) for n in range(1, 33) for v in range(10)]))
