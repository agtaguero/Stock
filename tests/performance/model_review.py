"""Frozen third numeric panel and an independent exhaustive row-location test.

Both tasks default to offline controls. Only synthetic examples are allowed.
The application never imports this module or accepts a configurable prompt.
"""

import argparse
import json
from collections import Counter
from itertools import permutations
from math import ceil
from random import Random
from statistics import median
from time import monotonic
from unittest.mock import patch

from services.research import model_protocol as protocol
from services.research.model_probe import probe_local
from services.research.model_protocol import LocalProtocol, ProbeError
from tests.performance import model_sweep

NUMERIC_SEED = 435922731
ORDERS = tuple(permutations(range(4)))


def amounts(rounds: int) -> list[tuple[int, int]]:
    if type(rounds) is not int or not 1 <= rounds <= model_sweep.MAX_ROUNDS:
        raise ValueError("评测轮数超出样本范围")
    rng = Random(NUMERIC_SEED)
    pairs = []
    for _ in range(8):
        prefix = rng.randrange(101, 999)
        suffix = rng.randrange(101, 999)
        place = 10 ** rng.randrange(8, 13)
        wide = prefix * place
        close = -rng.randrange(10**11, 10**13)
        signed = rng.randrange(1, 9) * place + rng.randrange(1, 9)
        left, right = rng.sample(range(10**11, 10**14), 2)
        pairs.extend(
            [
                (wide + suffix, wide + 10 * suffix),
                (close, close + 1),
                (signed, -signed),
                (left, -right),
            ]
        )
    return pairs[:rounds]


def labels_only(
    *, run_local: bool, protocol_name: LocalProtocol, model: str, port: int | None
) -> dict:
    """Keep table contents fixed across row permutations. Names and citations only."""
    checked = denied = 0
    tables = []
    original = protocol._FILINGS
    for order in ORDERS:
        by_source = {}
        target = []
        for filing in original:
            cells = protocol._cells(filing)
            rows = tuple(cells[i] for i in order)
            by_source[filing.source] = rows
            label = next(f"R{i}" for i, c in enumerate(rows, 1) if c.key == "parent")
            target.append(label)
            # Enumerate every candidate; only the exact field is admissible.
            for n in range(1, 5):
                row = f"R{n}"
                claim = json.dumps({"source": filing.source, "row": row, "unit": "分"})
                try:
                    cited = protocol._verify(claim, filing, rows)
                except ProbeError as exc:
                    if row == label or exc.code != "citation":
                        raise
                    denied += 1
                else:
                    if cited != label or row != label:
                        raise ValueError("选择了错误字段")
                    checked += 1
        if target[0] == target[1]:
            raise ValueError("更正必须移动目标行")
        tables.append((by_source, target))
    report = {
        "task": "locate",
        "network": "off",
        "planned_pairs": len(ORDERS),
        "accepted_controls": checked,
        "rejected_decoys": denied,
    }
    if not run_local:
        return report
    protocol.ProbeSession(protocol_name, model, mode="locate")
    timings = []
    counts: Counter[str] = Counter()
    results = []
    for index, (table, expected) in enumerate(tables, 1):
        start = monotonic()
        row: dict = {"pair": index, "expected_rows": expected}
        results.append(row)
        try:
            # The mapping is fixed before both independent requests. It never
            # changes the template, field names, verifier or monetary values.
            with patch.object(protocol, "_cells", lambda f, t=table: t[f.source]):
                output = probe_local(protocol_name, model, mode="locate", enabled=True, port=port)
        except ProbeError as exc:
            counts[exc.code] += 1
            row.update(status=exc.code, elapsed_ms=round((monotonic() - start) * 1000))
            if exc.code in ("mismatch", "citation"):
                continue
            break
        if [r.row for r in output.receipts] != expected or [
            r.value_fen for r in output.receipts
        ] != [f.value for f in original]:
            raise ValueError("核验回执与引用的原始证据不符")
        row.update(status="ok", elapsed_ms=output.elapsed_ms)
        timings.append(output.elapsed_ms)
    return {
        **report,
        "network": "loopback",
        "protocol": protocol_name,
        "model": model,
        "attempted_pairs": len(results),
        "verified_pairs": len(timings),
        "failures": dict(counts),
        "verified_pair_ms": {
            "median": median(timings),
            "p95": sorted(timings)[ceil(len(timings) * 0.95) - 1],
        }
        if timings
        else None,
        "rows": results,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task", choices=("locate", "extract"), required=True)
    parser.add_argument("--run-local", action="store_true")
    parser.add_argument("--protocol", choices=("llamacpp", "ollama"), default="llamacpp")
    parser.add_argument("--model", default="")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    if args.run_local and not args.model:
        parser.error("本机评测需指定本机模型别名")
    try:
        if args.task == "locate":
            report = labels_only(
                run_local=args.run_local,
                protocol_name=args.protocol,
                model=args.model,
                port=args.port,
            )
        else:
            with (
                patch.object(model_sweep, "SEED", NUMERIC_SEED),
                patch.object(model_sweep, "amounts", amounts),
            ):
                report = model_sweep.evaluate(
                    32,
                    run_local=args.run_local,
                    protocol=args.protocol,
                    model=args.model,
                    port=args.port,
                )
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(args.run_local and report["verified_pairs"] != report["planned_pairs"])


if __name__ == "__main__":
    raise SystemExit(main())
