"""Audit one predeclared, offline market measurement. No network or activation path."""

import argparse
import hashlib
import json
from collections import Counter
from collections.abc import Iterable, Iterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from services.market.quality import Coverage, coverage

CADENCE = {"scan": 30, "watch": 5, "price": 1, "depth": 1}
MAX_AGE = {"scan": 30_000, "price": 5_000, "depth": 3_000}
Code = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_.-]{1,80}$")]
Status = Literal[
    "ok",
    "stale",
    "conflict",
    "timeout",
    "unlicensed",
    "missing",
    "unknown",
    "suspended",
    "limited",
    "bad_clock",
    "invalid",
    "uncovered",
]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


def local_ms(stamp: datetime) -> bool:
    return stamp.utcoffset() == timedelta(hours=8) and stamp.microsecond % 1000 == 0


class Plan(Record):
    product: Code
    upstream: Code
    config: Code
    market: Code
    phase: Code
    purpose: Literal["scan", "watch", "price", "depth"]
    basis: Literal["quote", "trade", "book"]
    start: datetime
    checks: int = Field(ge=1, le=86400)
    roster: list[Code] = Field(min_length=1, max_length=20000)
    independent_halts: list[Code] = Field(default_factory=list)

    def at(self, index: int) -> datetime:
        return self.start + timedelta(seconds=index * CADENCE[self.purpose])

    @model_validator(mode="after")
    def valid(self) -> Self:
        if (self.purpose == "depth") != (self.basis == "book"):
            raise ValueError("盘口和价格必须按用途分别采样")
        if not local_ms(self.start) or self.at(self.checks - 1).date() != self.start.date():
            raise ValueError("固定上海时间，按交易日分开")
        if any(len(set(v)) != len(v) for v in [self.roster, self.independent_halts]):
            raise ValueError("名录有重复项")
        if not set(self.independent_halts).issubset(self.roster):
            raise ValueError("停牌样本超出名录")
        return self

    def fingerprint(self) -> str:
        canonical = json.dumps(self.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode()).hexdigest()


class Header(Record):
    plan_sha256: str = Field(pattern="^[0-9a-f]{64}$")


class Reading(Record):
    symbol: Code
    status: Status
    source: datetime | None = None
    received: datetime | None = None
    available: datetime | None = None
    book: Literal["five", "one_sided", "partial", "invalid", "unknown"] = "unknown"


class Check(Record):
    index: int = Field(ge=0)
    at: datetime
    scan_ms: int | None = Field(default=None, ge=0)
    readings: list[Reading] = Field(max_length=20000)


def quantiles(values: Counter[int]) -> dict[str, int | None]:
    result: dict[str, int | None] = {
        "n": values.total(),
        "median_ms": None,
        "p95_ms": None,
        "p99_ms": None,
        "max_ms": None,
    }
    if not values:
        return result
    n = values.total()
    targets = {
        key: (pct * n + 99) // 100
        for key, pct in (("median_ms", 50), ("p95_ms", 95), ("p99_ms", 99), ("max_ms", 100))
    }
    seen = 0
    for v, count in sorted(values.items()):
        seen += count
        for key, rank in targets.items():
            if seen >= rank and result[key] is None:
                result[key] = v
    return result


def milliseconds(duration: timedelta) -> int:
    return duration // timedelta(milliseconds=1)


class SampleAudit:
    """Validate one stream incrementally, retaining only summary counters."""

    def __init__(self, plan: Plan):
        self.plan = plan
        self.roster = set(plan.roster)
        self.halts = set(plan.independent_halts)
        self.eligible = len(self.roster) - len(self.halts)
        self.usage: Counter[int] = Counter()
        self.arrival: Counter[int] = Counter()
        self.release: Counter[int] = Counter()
        self.wait: Counter[int] = Counter()
        self.scans: Counter[int] = Counter()
        self.spans: Counter[int] = Counter()
        self.failures: Counter[str] = Counter()
        self.books: Counter[str] = Counter()
        self.seen = self.last = self.good = 0

    def observe(self, check: Check) -> Coverage:
        plan = self.plan
        if (
            check.index < self.last
            or check.index >= plan.checks
            or check.at != plan.at(check.index)
            or not local_ms(check.at)
        ):
            raise ValueError("重复、乱序或非约定采样点")
        self.last = check.index + 1
        self.seen += 1
        if check.scan_ms is not None:
            if plan.purpose != "scan":
                raise ValueError("只有整轮扫描记录扫描耗时")
            self.scans[check.scan_ms] += 1
        quality: dict[str, str] = {}
        timestamps = []
        for r in check.readings:
            if r.symbol not in self.roster or r.symbol in quality:
                raise ValueError("观测证券重复或不在预定名录")
            quality[r.symbol] = r.status
            if r.symbol in self.halts or r.status != "ok":
                continue
            if not (
                r.source
                and r.received
                and r.available
                and all(
                    local_ms(t) and t.date() == plan.start.date()
                    for t in [r.source, r.received, r.available]
                )
                and r.source <= r.received <= r.available <= check.at
            ):
                quality[r.symbol] = "bad_clock"
                continue
            age = milliseconds(check.at - r.source)
            self.usage[age] += 1
            self.arrival[milliseconds(r.received - r.source)] += 1
            self.release[milliseconds(r.available - r.received)] += 1
            self.wait[milliseconds(check.at - r.available)] += 1
            if plan.purpose == "scan":
                timestamps.append(r.source)
            if plan.purpose == "depth":
                self.books[r.book] += 1
                if r.book != "five":
                    quality[r.symbol] = "incomplete_book"
                    continue
            if plan.purpose in MAX_AGE and age > MAX_AGE[plan.purpose]:
                quality[r.symbol] = "stale"
        if len(timestamps) > 1:
            self.spans[milliseconds(max(timestamps) - min(timestamps))] += 1
        sample = coverage(self.roster, quality, confirmed_suspended=self.halts)
        self.good += sample.qualified
        self.failures.update(reason for _, reason in sample.failures)
        return sample

    def report(self) -> dict:
        """Missing leading, intermediate and trailing rounds stay in the denominator."""
        plan = self.plan
        failures = self.failures.copy()
        missing = plan.checks - self.seen
        if missing and self.eligible:
            failures["missed_round"] += self.eligible * missing
        expected = self.eligible * plan.checks
        assert expected == self.good + failures.total()
        ages, rounds = quantiles(self.usage), quantiles(self.scans)
        meets = self.good * 100 >= expected * 99
        if plan.purpose == "scan":
            meets &= self.scans.total() == plan.checks and (rounds["p95_ms"] or 0) <= 30_000
        if plan.purpose == "watch":
            meets &= self.usage.total() > 0 and (ages["p95_ms"] or 0) <= 10_000
        return {
            "plan_sha256": plan.fingerprint(),
            "day": plan.start.date().isoformat(),
            **plan.model_dump(
                include={"product", "upstream", "config", "market", "phase", "purpose", "basis"}
            ),
            "period_s": CADENCE[plan.purpose],
            "planned_checks": plan.checks,
            "missing_checks": missing,
            "excluded_halt_points": len(self.halts) * plan.checks,
            "expected": expected,
            "qualified": self.good,
            "failures": dict(failures),
            "coverage_pct": round(100 * self.good / expected, 5) if expected else None,
            "at_receipt": quantiles(self.arrival),
            "at_use": ages,
            "receipt_to_available": quantiles(self.release),
            "available_to_use": quantiles(self.wait),
            "scan_source_span": quantiles(self.spans),
            "scans": rounds,
            "books": dict(self.books),
            "numeric_target_met": meets if expected else None,
            "approved": False,
            "trading_days_credited": 0,
        }


def summarize(plan: Plan, rows: Iterable[Check]) -> dict:
    audit = SampleAudit(plan)
    for check in rows:
        audit.observe(check)
    return audit.report()


def observations(
    plan: Plan, lines: Iterable[str], *, check_type: type[Check] = Check
) -> Iterator[Check]:
    lines = iter(lines)
    if Header.model_validate_json(next(lines, "")).plan_sha256 != plan.fingerprint():
        raise ValueError("观察文件未绑定到当前计划")
    for line in lines:
        yield check_type.model_validate_json(line)


def audit(plan: Plan, lines: Iterable[str]) -> dict:
    return summarize(plan, observations(plan, lines))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("observations", type=Path, nargs="?")
    args = parser.parse_args()
    try:
        plan = Plan.model_validate_json(args.plan.read_text(encoding="utf-8"))
        if not args.observations:
            print(Header(plan_sha256=plan.fingerprint()).model_dump_json())
            return
        with args.observations.open(encoding="utf-8") as rows:
            print(json.dumps(audit(plan, rows), indent=2, ensure_ascii=False))
    except (OSError, ValidationError, ValueError, OverflowError):
        parser.error("输入不可读、格式错误或计划与观测不一致，已停止汇总")


if __name__ == "__main__":
    main()
