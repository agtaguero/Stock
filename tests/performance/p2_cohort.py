"""Rebuild the B-LAG test corpus and ledger fingerprints. No external access."""

import argparse
import json
from datetime import date, timedelta
from hashlib import sha256
from itertools import product
from pathlib import Path
from typing import cast

from services.market.instruments import is_session
from services.simulation.p2_cases import CAPITALS
from services.simulation.p2_cohort import CHANNELS, OUTCOMES, WAITS, Channel, read_cohort, report

HERE = Path(__file__).resolve().parent
EXAMPLES = HERE.parents[1] / "docs/evidence/p2"
DAYS = HERE / "fixtures/cohort-sessions.txt"
SUMMARY = EXAMPLES / "cohort.json"


def sessions() -> str:
    day = date(2025, 1, 1)
    days = []
    while day.year <= 2027:
        if is_session(day):
            days.append(day.isoformat())
        day += timedelta(days=1)
    return "\n".join(days) + "\n"


def encode(value: object) -> str:
    return json.dumps(value, allow_nan=False, separators=(",", ":"))


def exercise() -> dict:
    raw = [(EXAMPLES / f"cohort-{k}.csv").read_bytes() for k in ("plans", "prints")]
    plans = read_cohort(*raw)
    if (len(plans), sum(len(p.tape) for p in plans)) != (20, 77):
        raise ValueError("本次样例必须保留 20 份计划与 77 条原始观察")
    runs = []
    for capital, channel, minutes in product(CAPITALS, CHANNELS, WAITS):
        result = report(plans, capital, minutes, cast(Channel, channel))
        if not minutes and channel != "both":
            if result != report(plans, capital, 0, "both"):
                raise ValueError("原账本不应随通知选择变化")
            continue
        if sum(result["counts"]["all"]) != 20 or result["counts"]["all"][-1]:
            raise ValueError("样例里每份计划都应有原委托")
        runs.append(
            dict(
                capital=capital,
                mode=channel,
                wait=minutes,
                fees=result["fees"],
                final=result["final"],
                counts=result["counts"],
                ledgerSha256=sha256(encode(result["rows"]).encode()).hexdigest(),
            )
        )
    return dict(
        experiment="B-LAG / 1",
        plans=len(plans),
        observations=sum(len(p.tape) for p in plans),
        files=[sha256(b).hexdigest() for b in raw],
        outcomes=OUTCOMES,
        runs=runs,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    content = exercise()
    for path, text in ((DAYS, sessions()), (SUMMARY, encode(content) + "\n")):
        if write:
            path.write_bytes(text.encode())
        if path.read_bytes() != text.encode():
            raise SystemExit(
                f"{path.name} differs. Run python -m tests.performance.p2_cohort --write"
            )
    print(len(content["runs"]), "ledgers of 20 plans, 77 observations per scenario")


if __name__ == "__main__":
    main()
