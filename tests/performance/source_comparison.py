"""Compare five predeclared days locally. This code never activates a data product."""

import argparse
import json
from collections import defaultdict
from collections.abc import Iterator
from datetime import date, datetime, timedelta
from fractions import Fraction
from pathlib import Path
from typing import Literal, Self

from pydantic import Field, model_validator

from services.market.instruments import SHANGHAI

from .market_sampling import CADENCE, Code, Header, Plan, Record, audit, summarize


class Candidate(Record):
    product: Code
    upstream: Code | None
    config: Code
    availability: Literal["unconfirmed", "unopened", "local_records"]


class Day(Record):
    day: date
    roster: list[Code] = Field(min_length=1, max_length=20_000)
    independent_halts: list[Code] = Field(default_factory=list)


class Window(Record):
    phase: Code
    start: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$")
    checks: int = Field(ge=1, le=86_400)


class Comparison(Record):
    market: Code
    purpose: Literal["scan", "watch", "price", "depth"]
    basis: Literal["quote", "trade", "book"]
    scope: Literal["common_push", "roster"]
    windows: list[Window] = Field(min_length=1)
    days: list[Day] = Field(min_length=5, max_length=5)
    sources: list[Candidate] = Field(min_length=1)

    @model_validator(mode="after")
    def valid(self) -> Self:
        days = [item.day for item in self.days]
        if days != sorted(set(days)):
            raise ValueError("五个日期必须不重复且按时间排序")
        if len({c.product.casefold() for c in self.sources}) != len(self.sources):
            raise ValueError("候选产品不能重复")
        if len({s.phase.casefold() for s in self.windows}) != len(self.windows):
            raise ValueError("时段标识不能重复")
        if self.scope == "common_push":
            group = set(self.days[0].roster)
            if len(group) > 5 or any(set(d.roster) != group for d in self.days):
                raise ValueError("共同推送组须固定且最多五只")
        # All candidates share the same grid. Validate it even if no files are present.
        previous = None
        for plan in self.plans(self.sources[0]):
            if previous is not None and plan.start <= previous:
                raise ValueError("检查时段重叠或次序错误")
            previous = plan.start + timedelta(seconds=(plan.checks - 1) * CADENCE[self.purpose])
        return self

    def plans(self, source: Candidate) -> Iterator[Plan]:
        for day in self.days:
            for window in self.windows:
                yield Plan(
                    product=source.product,
                    upstream=source.upstream or "unknown",
                    config=source.config,
                    market=self.market,
                    phase=window.phase,
                    purpose=self.purpose,
                    basis=self.basis,
                    start=datetime.fromisoformat(f"{day.day}T{window.start}").replace(
                        tzinfo=SHANGHAI
                    ),
                    checks=window.checks,
                    roster=day.roster,
                    independent_halts=day.independent_halts,
                )


def prepare(comparison: Comparison, root: Path) -> int:
    """Write plans and header templates only, never fabricate a price or timestamp."""
    root.mkdir(mode=0o700)
    total = 0
    for source in comparison.sources:
        if source.availability != "local_records":
            continue
        for plan in comparison.plans(source):
            key = plan.fingerprint()
            (root / (key + ".plan.json")).write_text(
                plan.model_dump_json(indent=2) + "\n", encoding="utf-8"
            )
            (root / (key + ".header")).write_text(
                Header(plan_sha256=key).model_dump_json() + "\n", encoding="utf-8"
            )
            total += 1
    return total


def read(plan: Plan, root: Path, pending: set[Path]) -> dict:
    file = root / (plan.fingerprint() + ".jsonl")
    if file not in pending:
        return summarize(plan, []) | {"file_present": False}
    if file.is_symlink() or not file.is_file():
        raise ValueError("只接受普通观测文件")
    pending.remove(file)
    with file.open(encoding="utf-8") as lines:
        return audit(plan, lines) | {"file_present": True}


def compare(comparison: Comparison, root: Path) -> dict:
    if not root.is_dir():
        raise ValueError("无法读取观测目录")
    pending = {item for item in root.iterdir() if item.suffix == ".jsonl"}
    results = []
    upstreams: dict[str, list[str]] = defaultdict(list)
    for source in comparison.sources:
        result = source.model_dump() | {
            "observed_dates": [],
            "all_slices_met": None,
            "slices": [],
            "approved": False,
            "trading_days_credited": 0,
        }
        results.append(result)
        if source.upstream and source.upstream.casefold() not in {"unknown", "unverified"}:
            upstreams[source.upstream.casefold()].append(source.product)
        if source.availability != "local_records":
            continue
        rows = [read(plan, root, pending) for plan in comparison.plans(source)]
        # Do not pool per-slice P95s. One missing open cannot disappear in a busy afternoon.
        observed = sorted({r["day"] for r in rows if r["missing_checks"] < r["planned_checks"]})
        eligible = [r for r in rows if r["expected"]]
        expected = sum(r["expected"] for r in rows)
        good = sum(r["qualified"] for r in rows)
        worst = min(eligible, key=lambda r: Fraction(r["qualified"], r["expected"]), default=None)
        flags = [r["numeric_target_met"] for r in rows]
        result.update(
            observed_dates=observed,
            expected=expected,
            qualified=good,
            coverage_pct=round(100 * good / expected, 5) if expected else None,
            missing_files=sum(not r["file_present"] for r in rows),
            missing_checks=sum(r["missing_checks"] for r in rows),
            worst_coverage=(
                {key: worst[key] for key in ("day", "phase", "coverage_pct")} if worst else None
            ),
            all_slices_met=False if False in flags else None if None in flags else True,
            slices=rows,
        )
    if pending:
        raise ValueError("存在额外、重复或与试验范围不符的观测文件")
    return {
        "scope": comparison.scope,
        "basis": comparison.basis,
        "scheduled_dates": [d.day.isoformat() for d in comparison.days],
        "purpose": comparison.purpose,
        "market": comparison.market,
        "shared_declared_upstreams": {k: v for k, v in upstreams.items() if len(v) > 1},
        "products": results,
        "approved": False,
        "trading_days_credited": 0,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--prepare", type=Path)
    options.add_argument("--observations", type=Path)
    args = parser.parse_args()
    try:
        comparison = Comparison.model_validate_json(args.manifest.read_bytes())
        if args.prepare:
            print(
                json.dumps(
                    {"templates": prepare(comparison, args.prepare), "trading_days_credited": 0}
                )
            )
        else:
            print(json.dumps(compare(comparison, args.observations), ensure_ascii=False, indent=2))
    except (OSError, ValueError, OverflowError):
        parser.error(
            "请核对五日配置、观测文件与目录。请向新目录写入模板。汇总不会累计真实观察天数。"
        )


if __name__ == "__main__":
    main()
