"""Bind the three independent P2 exercises to one reproducible, network-free page."""

import argparse
import json
from pathlib import Path

from services.market.p2_market import exercise as collect
from services.research.p2_pairing import exercise as compare
from tests.performance.offline_page import with_data
from tests.performance.p2_holdout import exercise as recover

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = Path(__file__).with_name("p2-lab.html")
TARGET = ROOT / "docs/evidence/p2"

# Exact public fields for each fixed exercise. A new key, a bool supplied as
# an integer or an unexpected score must never silently enter the page.
MARKET = dict(
    upstreamRequests=1,
    subscribers=6,
    staleBlocked=True,
    privateIsolated=True,
    roster=100,
    expected=98,
    qualified=92,
    coverageBp=9388,
    timeouts=3,
    conflicts=1,
    stale=2,
    halts=2,
    externalRequests=0,
)
PAIRING = dict(
    assigned=20,
    ontimeA=18,
    ontimeB=19,
    common=17,
    correctA=16,
    correctB=15,
    rateABp=9412,
    rateBBp=8824,
    zeroInsufficient=True,
    sharedDedup=True,
    interventionExcluded=True,
    externalRequests=0,
    spentFen=0,
)
CHECKS = dict(
    ontimeABp=9000,
    ontimeBBp=9500,
    exposed=3,
    strictCommon=14,
    errorsRetained=3,
    simulatedFeeFen=98,
    holdoutBlocked=True,
    separateReview=True,
    reviewCannotSign=True,
    writeBlocked=True,
    privateReadBlocked=True,
    cIndependent=True,
)
HOLDOUT = dict(
    requests=2,
    claims=1,
    recovered=True,
    retryReused=True,
    overlapBlocked=True,
    revocationBlocked=True,
    observations=6,
    grossBp=560,
    costBp=140,
    netBp=420,
    benchmarkBp=500,
    orders=0,
    externalRequests=0,
)


def checked(actual: dict, expected: dict, internal: dict | None = None) -> dict:
    contract = expected | (internal or {})
    if (
        type(actual) is not dict
        or actual.keys() != contract.keys()
        or any(type(actual[k]) is not type(v) or actual[k] != v for k, v in contract.items())
    ):
        raise ValueError("合成演练未通过，停止生成资料")
    return {k: actual[k] for k in expected}


def run() -> dict:
    return {
        "market": checked(collect(), MARKET),
        "pairing": checked(compare(), PAIRING, CHECKS),
        "holdout": checked(recover(), HOLDOUT),
    }


def render() -> dict[str, str]:
    result = run()
    return {
        "lab.json": json.dumps(result, indent=2, allow_nan=False) + "\n",
        "lab.html": with_data(TEMPLATE, "__P2_REPORT__", result),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--write", action="store_true", help="Replace only the two named offline outputs"
    )
    args = parser.parse_args()
    for filename, body in render().items():
        path = TARGET / filename
        if path.is_symlink() or path.resolve().parent != TARGET:
            raise ValueError("仅允许写入仓库的指定资料目录")
        if args.write:
            path.write_text(body, encoding="utf-8")
        elif path.read_bytes() != body.encode("utf-8"):
            raise ValueError("离线材料与当前合成演练不一致")
        print(filename, len(body.encode("utf-8")))
