"""Exercise both directions of two full daily files without opening a database."""

import argparse
import json
from statistics import median
from time import perf_counter_ns

from services.market.file_comparison import compare_files
from tests.performance.import_history import _dates

# 80 symbols per side, one exclusive symbol on each side. Each common symbol
# has 250 dates, including observations beyond a 240-bar chart page.
COMMON = 79
DAYS = 250
COMPARE = COMMON * DAYS


def _units(n: int, places: int) -> str:
    scale = 10**places
    return f"{n // scale}.{n % scale:0{places}d}"


def payloads() -> tuple[bytes, bytes]:
    days = _dates()
    lines = [
        "exchange,code,trade_date,open,high,low,close,volume_shares,amount_yuan,pre_close,adjustment"
    ]
    ts = ["ts_code,trade_date,open,high,low,close,vol,amount,pre_close"]
    for number in range(COMMON + 2):
        for i, day in enumerate(days):
            close = 1800 + number + 2 * i
            price = _units(close, 2)
            shares = 250001 + number * DAYS + i
            code = 300000 + number
            prior = _units(close - 2, 2)
            ohl = f"{_units(close - 1, 2)},{_units(close + 5, 2)},{_units(close - 6, 2)}"
            if number != COMMON + 1:
                amount = _units(close * shares, 2)
                lines.append(f"SZ,{code},{day},{ohl},{price},{shares},{amount},{prior},raw")
            if number:
                if i in (0, 10):
                    price = _units(close + 1, 2)
                if i == 1:
                    prior = ""
                if i == 9:
                    shares += 100
                total = _units(close * shares, 5) if i != 10 else ""
                ts.append(
                    f"{code}.SZ,{day.replace('-', '')},{ohl},{price},{_units(shares, 2)},{total},{prior}"
                )
    return ("\n".join(lines) + "\n").encode(), (
        "\n".join([ts[0], *reversed(ts[1:])]) + "\n"
    ).encode()


def run(pairs: int):
    if not 1 <= pairs <= 100:
        raise ValueError("每个方向只允许 1 至 100 轮")
    a, b = payloads()
    counts = {
        "equal": COMPARE - 4 * COMMON,
        "onlyA": DAYS,
        "onlyB": DAYS,
        "different": 3 * COMMON,
        "incomplete": COMMON,
        "conflict": 0,
        "halted": 0,
    }
    expected = {
        "preCloseFen": (0, COMMON),
        "closeFen": (2 * COMMON, 0),
        "volumeShares": (COMMON, 0),
        "amountFen": (COMMON, COMMON),
    }
    samples = {"ab": [], "ba": []}
    for i in range(pairs):
        for direction in ("ab", "ba") if i % 2 == 0 else ("ba", "ab"):
            first, second = (a, b) if direction == "ab" else (b, a)
            start = perf_counter_ns()
            result = compare_files(first, second)
            samples[direction].append(round((perf_counter_ns() - start) / 1e6, 3))
            assert result.a.trades == result.b.trades == 20000
            assert result.a.symbols == result.b.symbols == 80
            assert result.union == (COMMON + 2) * DAYS and result.pairedTrades == COMPARE
            assert not result.sameFormatFamily and not result.identicalBytes
            groups = {g.kind: g for g in result.groups}
            assert {g.kind: g.count for g in result.groups} == counts
            assert len(result.fields) == 7 and len({x.field for x in result.fields}) == 7
            for field in result.fields:
                assert (field.different, field.missing) == expected.get(field.field, (0, 0))
                assert field.equal + field.different + field.missing == COMPARE
            assert groups["onlyA"].examples[0].symbol == (
                "300000.SZ" if direction == "ab" else "300080.SZ"
            )
            assert groups["onlyB"].examples[0].symbol == (
                "300080.SZ" if direction == "ab" else "300000.SZ"
            )
            edge = groups["different"].examples[0]
            assert edge.symbol == "300001.SZ" and edge.date == "2024-01-02"
            delta = edge.issues[0]
            assert delta.field == "closeFen"
            assert (delta.a, delta.b) == ((1801, 1802) if direction == "ab" else (1802, 1801))
    return {
        "bytes_a": len(a),
        "bytes_b": len(b),
        "pairs": pairs,
        "union": sum(counts.values()),
        "paired_trades": COMPARE,
        "groups": counts,
        "fields_checked": 7 * COMPARE,
        "samples_ms": samples,
        "median_ms": {name: median(values) for name, values in samples.items()},
        "max_ms": {name: max(values) for name, values in samples.items()},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pairs", type=int, default=1)
    print(json.dumps(run(parser.parse_args().pairs), indent=2))
