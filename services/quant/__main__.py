"""Run the P0 sample; optional repetitions expose cold and warm timings separately."""

import argparse
import json
import math
import statistics

from .fixtures import AS_OF
from .workers import run_fixture


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stress", action="store_true", help="include the 5000 + 5000 load")
    parser.add_argument("--as-of", default=AS_OF, help="ISO 8601 observation time with UTC offset")
    parser.add_argument("--repeat", type=int, default=1, help="measure 1 to 1000 identical runs")
    args = parser.parse_args()
    if not 1 <= args.repeat <= 1_000:
        parser.error("--repeat must be in [1, 1000]")
    try:
        report = run_fixture(args.stress, as_of=args.as_of)
    except ValueError as exc:
        parser.error(str(exc))
    if args.repeat > 1:
        stable = {key: value for key, value in report.items() if key != "resources"}
        warm: list[float] = []
        for _ in range(args.repeat - 1):
            trial = run_fixture(args.stress, as_of=args.as_of)
            measurement = trial.pop("resources")
            if not isinstance(measurement, dict) or trial != stable:
                raise RuntimeError("the same frozen input produced a different result")
            warm.append(measurement["wall_ms"])
        report["warm_runs"] = {
            "count": len(warm),
            "median_ms": statistics.median(warm),
            "p95_ms": sorted(warm)[math.ceil(0.95 * len(warm)) - 1],
            "max_ms": max(warm),
            "wall_ms": warm,
        }
    print(json.dumps(report, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
