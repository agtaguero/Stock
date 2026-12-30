"""Generate two fictional sources locally. No external files, products or quotes."""

import argparse
import json
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from .market_sampling import Check, Header, Plan, Reading
from .overlap_report import write_view
from .source_comparison import Comparison, compare


def scenario(*, full: bool, gaps: bool = False) -> Comparison:
    # The short and large grids share the same 1-in-100 failure rate.
    checks = 7200 if full else 100
    return Comparison.model_validate_json(
        json.dumps(
            {
                "market": "OFFLINE",
                "purpose": "price",
                "basis": "quote",
                "scope": "common_push",
                "windows": [
                    {"phase": "spread" if gaps else "same", "start": "09:30:00", "checks": checks},
                    {
                        "phase": "cluster" if gaps else "separate",
                        "start": "13:00:00",
                        "checks": checks,
                    },
                ],
                "days": [
                    {
                        "day": f"2026-12-{day}",
                        "roster": [f"DEMO0{i}" for i in range(1, 6)],
                    }
                    for day in range(21, 26)
                ],
                "sources": [
                    {
                        "product": f"DEMO_{name}",
                        "upstream": "DEMO_SHARED",
                        "config": "fictional.v1",
                        "availability": "local_records",
                    }
                    for name in ("A", "B")
                ],
            }
        )
    )


def checks(plan: Plan):
    offset = int(plan.product == "DEMO_B" and plan.phase == "separate")
    for i in range(plan.checks):
        stamp = plan.at(i)
        bad = (i // 20 + offset) % 5 if i % 20 == 0 else None
        if plan.phase == "cluster":
            # The same missing point count, all on one name near the centre of the window.
            bad = 0 if plan.checks // 2 <= i < plan.checks // 2 + plan.checks // 20 else None
        source = stamp - timedelta(milliseconds=500)
        received = stamp - timedelta(milliseconds=125)
        available = stamp - timedelta(milliseconds=15)
        readings = [
            Reading(symbol=code, status="timeout")
            if j == bad
            else Reading(
                symbol=code, status="ok", source=source, received=received, available=available
            )
            for j, code in enumerate(plan.roster)
        ]
        yield Check(index=i, at=stamp, readings=readings)


def exercise(*, full: bool = False, gaps: bool = False) -> dict:
    manifest = scenario(full=full, gaps=gaps)
    with TemporaryDirectory(prefix="stock-overlap-") as name:
        root = Path(name)
        for product in manifest.sources:
            for plan in manifest.plans(product):
                digest = plan.fingerprint()
                with (root / f"{digest}.jsonl").open("x", encoding="utf-8") as out:
                    print(Header(plan_sha256=digest).model_dump_json(), file=out)
                    for check in checks(plan):
                        print(check.model_dump_json(), file=out)
        result = compare(manifest, root, pair=("DEMO_A", "DEMO_B"), gaps=gaps)
    return {"synthetic": True, **result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--full", action="store_true", help="Use 7,200 checks per window")
    parser.add_argument("--gaps", action="store_true", help="Compare spread and consecutive gaps")
    parser.add_argument("--html", type=Path, help="Keep a new offline report after the example")
    args = parser.parse_args()
    result = exercise(full=args.full, gaps=args.gaps)
    if args.html:
        try:
            write_view(result, args.html)
        except OSError:
            parser.error("请另选新路径，目标已存在或不能写入")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
