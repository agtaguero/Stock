"""Rebuild the isolated two-day eligibility exercise and its offline comparison."""

import argparse
import json
from pathlib import Path

from services.simulation.p2_audit import review
from services.simulation.p2_cases import BUY_DAY, CAPITALS, RECEIPTS, SELL_DAY, cases, reference
from tests.performance.offline_page import with_data

ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "docs/evidence/p2"


def exercise() -> dict:
    runs = []
    for capital in CAPITALS:
        for channel in RECEIPTS:
            rows = cases(capital, channel)
            review(capital, channel, rows)
            runs.append(dict(capital=capital, channel=channel, rows=rows))
    sample = reference()
    if sample != {
        "cashAfterBuyFen": 8999490,
        "buyFeeFen": 510,
        "firstNavFen": 10019490,
        "sameDaySell": "insufficient_sellable",
        "nextSellable": 1000,
        "cashAfterSaleFen": 9418776,
        "sellFeeFen": 714,
        "finalShares": 600,
        "finalNavFen": 10042776,
        "duplicates": 1,
    }:
        raise ValueError("逐分复算未通过")
    return {
        "experiment": "SIM-RULES / 1.0",
        "buyDate": BUY_DAY.isoformat(),
        "sellDate": SELL_DAY.isoformat(),
        "receiptsSeconds": {name: list(times) for name, times in RECEIPTS.items()},
        "runs": runs,
        "reference": sample,
        "outbound": 0,
        "brokerOrders": 0,
        "personalRecords": None,
    }


def render() -> dict[str, str]:
    data = exercise()
    return {
        "execution.json": json.dumps(
            data, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        )
        + "\n",
        "execution.html": with_data(
            Path(__file__).with_name("p2-execution.html"), "__EXERCISE__", data
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    for name, body in render().items():
        path = TARGET / name
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body.encode())
        if path.read_bytes() != body.encode():
            raise ValueError(f"封存的 {name} 与复算不一致")
    print("D 复核通过。4 档本金 × 3 组回执 × 5 个时点，逐分算例一致。")


if __name__ == "__main__":
    main()
