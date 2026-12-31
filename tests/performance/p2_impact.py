"""Rebuild the fixed UI15 evidence without calling a provider, account or network."""

import argparse
import json
from collections import Counter
from dataclasses import asdict
from decimal import ROUND_CEILING, Decimal
from pathlib import Path
from statistics import mean
from time import process_time_ns

from services.research.p2_impact import (
    CHECKS,
    MARKS,
    Mark,
    Purpose,
    Trial,
    Version,
    estimate,
    realized,
    second_pass,
    validated,
)

OUTPUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/impact.json"


def observe(row: Mark) -> dict:
    view = row.view
    # Audit observed fill cost and B's fixed specification without the estimator or Fraction.
    side = Decimal(row.side)
    actual = side * (Decimal(row.fill_fen) / row.arrival_fen - 1) * 10000
    quantity = Decimal(view.size) / view.minute_volume
    base = (4 * 100 * quantity + view.half_spread).to_integral_value(rounding=ROUND_CEILING)
    exact = base + (34 if view.small else 0)
    original = estimate(Version.FIRST, view).impact
    fixed = estimate(Version.FIXED, view).impact
    if actual != realized(row) or base != original or exact != fixed:
        raise ValueError("独立重算与归档不符")
    return dict(
        **asdict(row),
        actual=int(actual),
        old=32,
        first=original,
        fixed=fixed,
        independent=second_pass(view),
        replay=int(exact),
    )


def report() -> dict:
    if not validated():
        raise RuntimeError("未获演练资格")
    rows = [observe(row) for row in MARKS]
    tests = []
    for case in CHECKS:
        result = dict(title=case.title, expected=asdict(case.expected), view=asdict(case.view))
        for version in Version:
            run = estimate(version, case.view)
            result[version.value] = {**asdict(run), "passed": run == case.expected}
        tests.append(result)
    q = Trial()
    for i in range(37):
        ticket = q.prepare(
            Version.FIXED, Purpose.RESEARCH if i % 2 == 0 else Purpose.WHAT_IF, i % len(rows)
        )
        if (
            not ticket
            or (out := q.commit(ticket)) is None
            or out.impact != rows[i % len(rows)]["fixed"]
        ):
            raise RuntimeError("合成试算结果缺失")
    stale = q.prepare(Version.FIXED, Purpose.RESEARCH, 0)
    q.stop()
    if not stale or q.commit(stale) or q.prepare(Version.FIXED, Purpose.WHAT_IF, 1):
        raise RuntimeError("停用后仍可写入结果")
    averages = {
        k: mean(r[k] for r in rows)
        for k in ("actual", "old", "first", "fixed", "independent", "replay")
    }
    return dict(
        version="UI15/1",
        unit="bp",
        rows=rows,
        cases=tests,
        means=averages,
        first=sum(x["1.0"]["passed"] for x in tests),
        fixed=sum(x["1.1"]["passed"] for x in tests),
        stop=Counter(code for code, _ in q.ledger),
        scope=[x.value for x in Purpose],
        outbound=0,
        accountWrites=0,
    )


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--write", action="store_true")
    args = cli.parse_args()
    start = process_time_ns()
    data = report()
    used = process_time_ns() - start
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if args.write:
        OUTPUT.write_text(text, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != text:
        raise SystemExit("演练与归档不符")
    print(data["version"], data["means"], data["stop"], "local process CPU ns", used)


if __name__ == "__main__":
    main()
