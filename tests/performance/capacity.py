"""One disposable, synthetic market day through the real P0 file writer and reader.

No service, paid feed or user directory is involved. This measures file operations,
not fresh data, SQLite publication, HTTP transfer or screen rendering.
"""

import argparse
import json
import random
import resource
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter_ns

import duckdb

from services.market.history import Row, read_batch, write_batch
from services.market.instruments import DEMO_DAY, ENDS, SHANGHAI, STARTS, hhmmss

from .http_mix import Record, summarize

SEED = 1229
FOCUS = "TEST0001"
CUT = "10:32:00"


def elapsed(start: int) -> float:
    return (perf_counter_ns() - start) / 1_000_000


def candles(n: int, part: int):
    """Use the demo calendar, with an independent price walk and millisecond arrival jitter."""
    rand = random.Random(SEED)
    quotes: list[Row] = []
    for i in range(1, n + 1):
        opening = rand.randint(5000, 30000)
        quotes.append(
            dict(
                instrument_id=f"TEST{i:04d}",
                session_date=DEMO_DAY.isoformat(),
                revision=1,
                quality="ok",
                open_fen=opening,
                low_fen=opening,
                high_fen=opening,
                close_fen=opening,
                volume_shares=0,
                amount_fen=0,
            )
        )
    midnight = datetime.combine(DEMO_DAY, datetime.min.time(), SHANGHAI)
    block: list[Row] = []
    for j, (start, end) in enumerate(zip(STARTS, ENDS, strict=True)):
        base = midnight + timedelta(seconds=end)
        minute = hhmmss(start)
        stamp = base.isoformat()
        for d in quotes:
            opening = d["close_fen"]
            close = opening + rand.randint(-8, 8)
            low = min(opening, close) - rand.randint(0, 4)
            high = max(opening, close) + rand.randint(0, 4)
            shares = 100 * rand.randint(1, 2400)
            amount = shares * rand.randint(low, high)
            received = base + timedelta(milliseconds=rand.randint(0, 850))
            available = received + timedelta(milliseconds=rand.randint(1, 200))
            d.update(
                close_fen=close,
                high_fen=max(d["high_fen"], high),
                low_fen=min(d["low_fen"], low),
                volume_shares=d["volume_shares"] + shares,
                amount_fen=d["amount_fen"] + amount,
                published_at=stamp,
                received_at=received.isoformat(),
                available_at=available.isoformat(),
            )
            block.append(
                dict(
                    d,
                    minute=minute,
                    open_fen=opening,
                    high_fen=high,
                    low_fen=low,
                    volume_shares=shares,
                    amount_fen=amount,
                )
            )
        if (j + 1) % part == 0 or j + 1 == len(STARTS):
            yield "minute", block
            block = []
    yield "day", quotes


def benchmark(root: Path, n: int, part: int, samples: int) -> Record:
    if not (
        1 <= n <= 5000 and 1 <= part <= len(STARTS) and part * n <= 100_000 and 1 <= samples <= 1000
    ):
        raise ValueError("invalid scale or block size")
    files: list[str] = []
    group = []
    measured = []
    focus = []
    cross = []
    start = perf_counter_ns()
    for period, rows in candles(n, part):
        t = perf_counter_ns()
        record = write_batch(root, rows, period=period)
        write_ms = elapsed(t)
        t = perf_counter_ns()
        reread = read_batch(root, record)
        read_ms = elapsed(t)
        if rows != reread:
            raise ValueError("content mismatch")
        del reread
        path = root / record["path"]
        group.append(
            dict(
                period=period,
                rows=len(rows),
                bytes=path.stat().st_size,
                write_ms=write_ms,
                read_ms=read_ms,
                id=record["id"],
                sha256=record["sha256"],
            )
        )
        if period == "day":
            if (
                sum(r[2] for r in focus) != rows[0]["volume_shares"]
                or focus[-1][1] != rows[0]["close_fen"]
            ):
                raise ValueError("day does not match minutes")
            break
        files.append(str(path))
        focus.extend(
            (r["minute"], r["close_fen"], r["volume_shares"])
            for r in rows
            if r["instrument_id"] == FOCUS
        )
        cross.extend(
            (r["instrument_id"], r["close_fen"], r["volume_shares"])
            for r in rows
            if r["minute"] == CUT
        )
    ingest = elapsed(start)
    if len(focus) != len(STARTS) or len(cross) != n:
        raise ValueError("invalid cardinality")
    with duckdb.connect(
        ":memory:",
        config={
            "threads": 1,
            "autoload_known_extensions": False,
            "autoinstall_known_extensions": False,
        },
    ) as db:
        for index in range(samples + 1):
            for name, query, key, expected in (
                (
                    "symbol",
                    "SELECT minute,close_fen,volume_shares FROM read_parquet(?) WHERE instrument_id=? ORDER BY minute",
                    FOCUS,
                    focus,
                ),
                (
                    "cross",
                    "SELECT instrument_id,close_fen,volume_shares FROM read_parquet(?) WHERE minute=? ORDER BY instrument_id",
                    CUT,
                    cross,
                ),
            ):
                t = perf_counter_ns()
                actual = db.execute(query, [files, key]).fetchall()
                ms = elapsed(t)
                if actual != expected:
                    raise ValueError("query mismatch")
                measured.append(
                    {"name": name if index else f"first.{name}", "ms": ms, "status": "ok"}
                )
    return {
        "seed": SEED,
        "symbols": n,
        "bars_per_symbol": len(STARTS),
        "max_bars_per_file": part,
        "rows": sum(p["rows"] for p in group),
        "minute_bytes": sum(p["bytes"] for p in group if p["period"] == "minute"),
        "day_bytes": group[-1]["bytes"],
        "roundtrip_ms": ingest,
        "peak_rss_kib_linux": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        "files": group,
        "summary": summarize(measured),
        "raw": measured,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--symbols", type=int, default=5000)
    parser.add_argument("--part", type=int, default=14)
    parser.add_argument("--samples", type=int, default=100)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="stock-capacity-") as path:
        result = benchmark(Path(path), args.symbols, args.part, args.samples)
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
