"""Time a fixed set of valid daily exports, checking all price and metadata fields separately."""

import random
import statistics
import time
from collections.abc import Callable
from datetime import datetime
from operator import attrgetter

from services.market.imports import parse_daily
from services.market.instruments import SHANGHAI

CASES = ("base", "few", "mixed", "many")
NOW = datetime(2026, 12, 29, 16, tzinfo=SHANGHAI)
_ROW = attrgetter(
    "symbol",
    "name",
    "trade_date",
    "open_fen",
    "high_fen",
    "low_fen",
    "close_fen",
    "volume_shares",
    "amount_fen",
    "pre_close_fen",
)
_META = attrgetter(
    "format",
    "adjustment",
    "duplicates",
    "skipped_suspensions",
    "warnings",
    "sha256",
    "received_at",
    "available_at",
    "suspended_keys",
)


def _decimal(value: int, places: int = 2) -> str:
    whole, fraction = divmod(abs(value), 10**places)
    return ("-" if value < 0 else "") + f"{whole}.{fraction:0{places}d}"


def fixture(case: str, symbols: int = 5000) -> bytes:
    if case not in CASES or type(symbols) is not int or not 1 <= symbols <= 5000:
        raise ValueError("invalid daily fixture")
    rng = random.Random(8717241)
    header = "ts_code,trade_date,open,high,low,close,pre_close,vol,amount"
    lines = [header if case == "base" else header + ",change,pct_chg"]
    for i in range(symbols):
        reference = 1000 + (i * 127 + 37) % 300
        for j, day in enumerate((25, 26, 29, 30)):
            if case in ("base", "few"):
                price = 1000 + ((i * 521) ** 2 + 23 * j + 17) % 300
            elif case == "mixed":
                price = max(100, reference + rng.randrange(-90, 91))
            else:
                price = rng.randrange(111100, 2900000)
            line = (
                f"{300000 + i}.SZ,202512{day},11,30000,0.99,"
                f"{_decimal(price)},{_decimal(reference)},1,1.110"
            )
            if case != "base":
                delta = price - reference
                digits = 2 if case == "few" else 6
                q = (abs(delta) * 10 ** (digits + 2) + reference // 2) // reference
                line += f",{_decimal(delta)},{_decimal(-q if delta < 0 else q, digits)}"
            lines.append(line)
            reference = price
    return ("\n".join(lines) + "\n").encode()


def compare(
    previous: Callable, initial: Callable | None, *, rounds: int = 6, symbols: int = 5000
) -> dict:
    """Rotate two or three readers and reverse each order, without timing the checks."""
    if type(rounds) is not int or not 1 <= rounds <= 24:
        raise ValueError("invalid number of rounds")
    inputs = {case: fixture(case, symbols) for case in CASES}
    readers = {"previous": previous}
    if initial is not None:
        readers["initial"] = initial
    readers["current"] = parse_daily
    names = tuple(readers)
    events = []
    expected = {}

    def measure(case: str, name: str, record: bool):
        t0 = time.process_time_ns()
        start = time.perf_counter_ns()
        parsed = readers[name](inputs[case], now=NOW)
        elapsed = time.perf_counter_ns() - start
        cpu = time.process_time_ns() - t0
        data = _META(parsed), tuple(map(_ROW, parsed.rows))
        if (
            len(parsed.rows) != 4 * symbols
            or parsed.warnings
            or parsed.duplicates
            or parsed.skipped_suspensions
            or getattr(parsed, "change_examples", ())
            or getattr(parsed, "discrepancy_count", 0)
            or expected.setdefault(case, data) != data
        ):
            raise ValueError("daily outputs differ or contain unexpected warnings")
        if record:
            events.append(
                dict(
                    source=case,
                    name=name,
                    cpu_us=round(cpu / 1000),
                    elapsed_us=round(elapsed / 1000),
                )
            )

    for case in CASES:
        for name in names:
            measure(case, name, False)
    for i in range(rounds):
        rotation = i % len(names)
        order = names[rotation:] + names[:rotation]
        for case in CASES if i % 2 == 0 else CASES[::-1]:
            for name in order + order[::-1]:
                measure(case, name, True)
    return dict(
        rows=4 * symbols, bytes={key: len(src) for key, src in inputs.items()}, trials=events
    )


def timings(replay: dict) -> dict:
    return {
        case: {
            name: statistics.median(
                row["cpu_us"]
                for row in replay["trials"]
                if row["source"] == case and row["name"] == name
            )
            for name in dict.fromkeys(t["name"] for t in replay["trials"])
        }
        for case in CASES
    }
