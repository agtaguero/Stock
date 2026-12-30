"""Fictional two-feed examples for the offline trade alignment audit."""

import argparse
import json
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from .market_sampling import Header, Plan, Reading
from .overlap_demo import scenario
from .overlap_report import write_view
from .source_comparison import Comparison, compare
from .trade_alignment import Trade, TradeCheck


def configuration() -> Comparison:
    setup = scenario(full=False).model_dump(mode="json")
    setup["basis"] = "trade"
    for item, phase in zip(setup["windows"], ("matched", "opaque"), strict=True):
        item.update(phase=phase, checks=20)
    for source in setup["sources"]:
        source["config"] = "fictional.trades.v1"
    return Comparison.model_validate_json(json.dumps(setup))


def checks(plan: Plan):
    second = plan.product == "DEMO_B"
    for i in range(plan.checks):
        stamp = plan.at(i)
        readings, trades = [], []
        for j, symbol in enumerate(plan.roster):
            # Each 100-point period includes two timeouts, one per feed.
            case = i * len(plan.roster) + j
            if case == (99 if second else 98):
                readings.append(Reading(symbol=symbol, status="timeout"))
                continue
            when = stamp
            if case == 0 or (second and case == 5):
                when -= timedelta(milliseconds=500)
            readings.append(
                Reading(symbol=symbol, status="ok", source=when, received=stamp, available=stamp)
            )
            fields = dict(
                symbol=symbol,
                price=1000,
                tick=1,
                unit="fen",
                adjustment="raw",
                precision="millisecond",
                origin="exchange",
                series="DEMO_MATCH",
                sequence=int(stamp.strftime("%H%M%S")) * 10 + j,
            )
            if second:
                if case == 1:
                    continue
                if case == 2:
                    fields["adjustment"] = "adjusted"
                elif case == 3:
                    fields.update(tick=2, price=1001)
                elif case == 4:
                    fields["precision"] = "second"
                elif case == 5:
                    fields["price"] = 1010
                elif case == 6 or (plan.phase == "opaque" and 10 <= case < 90):
                    fields["origin"] = "provider"
                elif case == 7:
                    fields["sequence"] += 100_000_000
                elif case == 8:
                    fields["price"] = 1010 if plan.phase == "matched" else 1001
            if case == 3 and not second:
                fields["tick"] = 2
            trades.append(Trade(**fields))
        # A row-position join would incorrectly pair a number of these points.
        yield TradeCheck(
            index=i,
            at=stamp,
            readings=readings[::-1] if second else readings,
            trades=trades if second else trades[::-1],
        )


def write(manifest: Comparison, root: Path) -> None:
    for source in manifest.sources:
        for plan in manifest.plans(source):
            digest = plan.fingerprint()
            with (root / (digest + ".jsonl")).open("x", encoding="utf-8") as out:
                print(Header(plan_sha256=digest).model_dump_json(), file=out)
                for row in checks(plan):
                    print(row.model_dump_json(), file=out)


def exercise() -> dict:
    manifest = configuration()
    with TemporaryDirectory(prefix="stock-trade-demo-") as name:
        root = Path(name)
        write(manifest, root)
        counts = compare(manifest, root, pair=("DEMO_A", "DEMO_B"), trades=True)
    return {"synthetic": True, **counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, help="Write one new offline example")
    args = parser.parse_args()
    result = exercise()
    if args.html:
        try:
            write_view(result, args.html)
        except OSError:
            parser.error("请使用可写的新路径")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
