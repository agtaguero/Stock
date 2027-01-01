"""Rebuild the post-disclosure checks on the same four synthetic tables locally."""

import argparse
import json
from pathlib import Path
from typing import Any

from services.quant.p2_year import as_files, digest, review, sample
from services.quant.p2_year_gaps import FEES, STRESS, study
from services.quant.p2_year_store import SNAPSHOT

HERE = Path(__file__).resolve().parents[2] / "docs/evidence/p2"
OUTPUT = HERE / "year-gaps.json"


def exercise() -> dict[str, Any]:
    source = json.loads((HERE / "year-review.json").read_text(encoding="utf8"))
    book = sample()
    original = review(book)
    if (
        digest(as_files(book)) != SNAPSHOT
        or source["snapshot"] != SNAPSHOT
        or source["report"] != original
        or source["result"] != digest(original)
    ):
        raise ValueError("两次原始报告不一致")
    stage = original["stages"][2]
    return dict(
        snapshot=SNAPSHOT,
        source=source["result"],
        fees=list(FEES),
        stress=list(STRESS),
        results=study(stage["rows"]),
    )


def render() -> str:
    return json.dumps(exercise(), ensure_ascii=False, indent=2, allow_nan=False) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    options = parser.parse_args()
    result = render()
    if options.write:
        OUTPUT.write_text(result, encoding="utf8")
    elif OUTPUT.read_text(encoding="utf8") != result:
        raise ValueError("敏感度结果不一致")
    rows = json.loads(result)["results"]
    print(len(rows), "cases", sum(len(v["scenarios"]) for v in rows), "assumptions")
    for row in rows:
        if row["fee"] == 0:
            print({k: v for k, v in row.items() if k != "scenarios"})
