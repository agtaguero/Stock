"""Check extraction of varied amounts in an isolated test process. Offline by default."""

import argparse
import json
from collections import Counter
from dataclasses import asdict, replace
from math import ceil
from random import Random
from statistics import median
from time import monotonic
from unittest.mock import patch

from services.research import model_protocol
from services.research.model_probe import probe_local
from services.research.model_protocol import LocalProtocol, ProbeError

SEED = 20261229
MAX_ROUNDS = 32


def amounts(rounds: int) -> list[tuple[int, int]]:
    """Stable prefix of positive, negative, zero, adjacent and wide values, in fen."""
    if type(rounds) is not int or not 1 <= rounds <= MAX_ROUNDS:
        raise ValueError(f"轮数需在 1 至 {MAX_ROUNDS} 之间")
    rng = Random(SEED)
    pairs = [
        (rng.randrange(100000, 200000), rng.randrange(200000, 300000)),
        (906211, 906210),
        (99999, 100000),
        (0, 7),
        (-4813, -4183),
        (-73, 73),
        (60001, -60001),
        (9100000008, 9100000080),
        (80808081, 80808018),
        (121121121, 112112112),
    ]
    while len(pairs) < rounds:
        pairs.append((rng.randrange(-(10**11), 10**11), rng.randrange(-(10**11), 10**11)))
    return pairs[:rounds]


def _control(original: model_protocol._Filing, changed: model_protocol._Filing) -> None:
    """First prove the correct number passes, then replay the hard-coded desktop answer."""
    claim = {"source": changed.source, "value": changed.value, "unit": "分"}
    model_protocol._verify(json.dumps(claim), changed)
    claim["value"] = original.value
    try:
        model_protocol._verify(json.dumps(claim), changed)
    except ProbeError as error:
        if error.code == "mismatch":
            return
        raise
    raise ValueError("未能拒绝写死的财报金额")


def evaluate(
    rounds: int,
    *,
    run_local: bool = False,
    protocol: LocalProtocol = "llamacpp",
    model: str = "",
    port: int | None = None,
) -> dict:
    originals = model_protocol._FILINGS
    fixtures = [
        tuple(replace(f, value=v) for f, v in zip(originals, pair, strict=True))
        for pair in amounts(rounds)
    ]
    for pair in fixtures:
        with patch.object(model_protocol, "_FILINGS", pair):
            for base, varied in zip(originals, pair, strict=True):
                _control(base, varied)
    report = {
        "seed": SEED,
        "planned_pairs": rounds,
        "accepted_controls": rounds * 2,
        "rejected_constant_answers": rounds * 2,
        "network": "off",
    }
    if run_local is not True:
        return report
    # Avoid echoing malformed model IDs from the command line in a saved report.
    model_protocol.ProbeSession(protocol, model)
    timings: list[int] = []
    rows: list[dict] = []
    failures: Counter[str] = Counter()
    incoming = outgoing = 0
    for index, pair in enumerate(fixtures, start=1):
        row: dict = {"pair": index, "expected_fen": [item.value for item in pair]}
        rows.append(row)
        start = monotonic()
        try:
            # Only swap the two numeric literals in the private CLI process.
            # No test switch, external data or prompt parameter in the application.
            with patch.object(model_protocol, "_FILINGS", pair):
                result = probe_local(protocol, model, enabled=True, port=port)
        except ProbeError as error:
            failures[error.code] += 1
            row.update(status=error.code, elapsed_ms=round((monotonic() - start) * 1000))
            if error.code == "mismatch":
                continue  # New, independent example. Never retry a failed one.
            break
        if [r.value_fen for r in result.receipts] != row["expected_fen"]:
            raise ValueError("核验结果偏离预先固定的金额")
        row.update(
            status="ok", elapsed_ms=result.elapsed_ms, receipts=[asdict(r) for r in result.receipts]
        )
        incoming += sum(r.input_tokens for r in result.receipts)
        outgoing += sum(r.output_tokens for r in result.receipts)
        timings.append(result.elapsed_ms)
    return {
        **report,
        "network": "loopback",
        "protocol": protocol,
        "model": model,
        "attempted_pairs": len(rows),
        "verified_pairs": len(timings),
        "failures": dict(failures),
        "verified_input_tokens": incoming,
        "verified_output_tokens": outgoing,
        "verified_pair_ms": (
            {"median": median(timings), "p95": sorted(timings)[ceil(0.95 * len(timings)) - 1]}
            if timings
            else None
        ),
        "rows": rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=12)
    parser.add_argument("--run-local", action="store_true")
    parser.add_argument("--protocol", choices=("llamacpp", "ollama"), default="llamacpp")
    parser.add_argument("--model", default="")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    if args.run_local and not args.model:
        parser.error("本机评测需要传入 --model 指定本机模型别名")
    try:
        report = evaluate(**vars(args))
    except ValueError as error:
        parser.error(str(error))
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(args.run_local and report["verified_pairs"] != args.rounds)


if __name__ == "__main__":
    raise SystemExit(main())
