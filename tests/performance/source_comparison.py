"""Compare five predeclared days locally. This code never activates a data product."""

import argparse
import json
from collections import Counter, defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from fractions import Fraction
from pathlib import Path
from typing import Literal, Self

from pydantic import Field, model_validator

from services.market.instruments import SHANGHAI

from . import trade_alignment
from .coverage_runs import CoverageRuns
from .market_sampling import (
    CADENCE,
    Check,
    Code,
    Header,
    Plan,
    Record,
    SampleAudit,
    observations,
    summarize,
)
from .overlap_report import write_view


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


@contextmanager
def records(
    plan: Plan, root: Path, pending: set[Path], *, trades: bool = False
) -> Iterator[Iterator[Check] | None]:
    """Validate the header of each available stream, including header-only files."""
    file = root / (plan.fingerprint() + ".jsonl")
    if file not in pending:
        yield None
        return
    if file.is_symlink() or not file.is_file():
        raise ValueError("只接受普通观测文件")
    pending.remove(file)
    with file.open(encoding="utf-8") as lines:
        yield observations(plan, lines, check_type=trade_alignment.TradeCheck if trades else Check)


def read(plan: Plan, root: Path, pending: set[Path], *, trades: bool = False) -> dict:
    with records(plan, root, pending, trades=trades) as rows:
        return summarize(plan, rows or ()) | {"file_present": rows is not None}


def screened(
    audit: SampleAudit, rows: Iterator[Check] | None
) -> Iterator[tuple[set[str] | None, Check | None]]:
    """Expose failures and the associated check. Missing rounds use no roster copy."""
    cursor = 0
    for row in rows or ():
        sample = audit.observe(row)
        while cursor < row.index:
            yield None, None
            cursor += 1
        yield {symbol for symbol, _ in sample.failures}, row
        cursor += 1
    while cursor < audit.plan.checks:
        yield None, None
        cursor += 1


def partition(expected: int, left: int, right: int, both: int) -> dict:
    if not (
        0 <= both <= min(left, right)
        and max(left, right) <= expected
        and left + right - both <= expected
    ):
        raise ValueError("两侧合格点数与共同名录不符")
    either = left + right - both
    return {
        "expected": expected,
        "both": both,
        "left_only": left - both,
        "right_only": right - both,
        "neither": expected - either,
        "both_pct": round(100 * both / expected, 5) if expected else None,
        "either_pct": round(100 * either / expected, 5) if expected else None,
    }


def overlap(
    comparison: Comparison,
    pair: tuple[str, str],
    root: Path,
    pending: set[Path],
    *,
    gaps: bool = False,
    trades: bool = False,
) -> tuple[dict[str, list[dict]], dict]:
    if trades and (comparison.purpose != "price" or comparison.basis != "trade"):
        raise ValueError("仅核对按最近成交采样的价格")
    local = {s.product: s for s in comparison.sources if s.availability == "local_records"}
    left, right = pair
    if left == right or left not in local or right not in local:
        raise ValueError("请指定两个不同且有本机观测记录的产品")
    by_name: dict[str, list[dict]] = {left: [], right: []}
    slices = []
    accumulated: Counter[str] = Counter()
    # Both plans originate from a single validated manifest. Pair by planned time and
    # symbol, never by file order. Hold at most one round from each product.
    plans = zip(comparison.plans(local[left]), comparison.plans(local[right]), strict=True)
    for a, b in plans:
        audit_a, audit_b = SampleAudit(a), SampleAudit(b)
        runs = CoverageRuns(a) if gaps else None
        alignment: Counter[str] = Counter()
        both = 0
        with (
            records(a, root, pending, trades=trades) as raw_a,
            records(b, root, pending, trades=trades) as raw_b,
        ):
            for (fa, row_a), (fb, row_b) in zip(
                screened(audit_a, raw_a), screened(audit_b, raw_b), strict=True
            ):
                if runs is not None:
                    runs.observe(fa, fb)
                if fa is not None and fb is not None:
                    failed = fa | fb
                    both += audit_a.eligible - len(failed)
                    if trades and row_a is not None and row_b is not None:
                        trade_alignment.observe(alignment, row_a, row_b, failed | audit_a.halts)
            counts = partition(audit_a.eligible * a.checks, audit_a.good, audit_b.good, both)
            if runs is not None:
                counts["gaps"] = runs.finish(counts)
            if trades:
                counts["trades"] = trade_alignment.breakdown(alignment, both, counts["expected"])
                accumulated.update(alignment)
            slices.append({"day": a.start.date().isoformat(), "phase": a.phase, **counts})
            by_name[left].append(audit_a.report() | {"file_present": raw_a is not None})
            by_name[right].append(audit_b.report() | {"file_present": raw_b is not None})
    totals = partition(
        sum(r["expected"] for r in slices),
        sum(r["qualified"] for r in by_name[left]),
        sum(r["qualified"] for r in by_name[right]),
        sum(r["both"] for r in slices),
    )
    if trades:
        totals["trades"] = trade_alignment.breakdown(
            accumulated, totals["both"], totals["expected"]
        )
    return by_name, {"left": left, "right": right, **totals, "slices": slices}


def compare(
    comparison: Comparison,
    root: Path,
    *,
    pair: tuple[str, str] | None = None,
    gaps: bool = False,
    trades: bool = False,
) -> dict:
    if trades and pair is None:
        raise ValueError("成交对照需要先指定两个来源")
    if gaps and pair is None:
        raise ValueError("连续缺口需要先指定两个来源")
    if not root.is_dir():
        raise ValueError("无法读取观测目录")
    pending = {item for item in root.iterdir() if item.suffix == ".jsonl"}
    results = []
    paired: dict[str, list[dict]] = {}
    joint = {}
    if pair is not None:
        paired, joint = overlap(comparison, pair, root, pending, gaps=gaps, trades=trades)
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
        rows = paired.get(source.product) or [
            read(plan, root, pending, trades=trades) for plan in comparison.plans(source)
        ]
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
        **({"overlap": joint} if pair else {}),
        "approved": False,
        "trading_days_credited": 0,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--prepare", type=Path)
    options.add_argument("--observations", type=Path)
    parser.add_argument(
        "--pair",
        nargs=2,
        metavar=("LEFT", "RIGHT"),
        help="在同一证券和时点核对两份本机记录的有效覆盖",
    )
    parser.add_argument("--html", type=Path, help="为 --pair 的结果另存一个新的离线核对页")
    parser.add_argument("--gaps", action="store_true", help="按时段分开核对同一证券连续缺几轮")
    parser.add_argument("--trades", action="store_true", help="在共同合格点中核对同一笔成交的价格")
    args = parser.parse_args()
    if args.trades and not args.pair:
        parser.error("成交对照需要 --pair")
    if args.gaps and not args.pair:
        parser.error("连续缺口需要 --pair")
    if args.html and not args.pair:
        parser.error("离线页需要 --pair")
    if args.pair and not args.observations:
        parser.error("仅在读取观察记录时可以核对两个来源")
    try:
        comparison = Comparison.model_validate_json(args.manifest.read_bytes())
        if args.prepare:
            print(
                json.dumps(
                    {"templates": prepare(comparison, args.prepare), "trading_days_credited": 0}
                )
            )
        else:
            pair = (args.pair[0], args.pair[1]) if args.pair else None
            result = compare(
                comparison, args.observations, pair=pair, gaps=args.gaps, trades=args.trades
            )
            if args.html:
                write_view(result, args.html)
            print(json.dumps(result, ensure_ascii=False, indent=2))
    except FileExistsError:
        parser.error("请使用不存在的新路径，已有文件未被改写")
    except (OSError, ValueError, OverflowError):
        parser.error(
            "请核对五日配置、观测文件与目录。请向新目录写入模板。汇总不会累计真实观察天数。"
        )


if __name__ == "__main__":
    main()
