"""Outcome-blind stratified review for closed observation windows."""

from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256

from packages.contracts.intake import AuditCount, HoldGroup
from services.market.instruments import SHANGHAI

GROUPS: tuple[HoldGroup, ...] = ("来源不足", "难以验证", "重复信息", "投入过高")
LIMIT = 10
RULE = "分层轮抽 1.0"


@dataclass(frozen=True, slots=True)
class Candidate:
    key: str
    group: HoldGroup
    filed: datetime
    due: datetime


@dataclass(frozen=True, slots=True)
class Draw:
    counts: tuple[AuditCount, ...]
    selected: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class DrawRule:
    frozen: datetime
    seed: str
    cutoff: datetime

    def __post_init__(self) -> None:
        if any(t.utcoffset() is None for t in (self.frozen, self.cutoff)):
            raise ValueError("抽查规则需要时区")
        start = self.frozen.astimezone(SHANGHAI)
        end = self.cutoff.astimezone(SHANGHAI)
        if (
            not self.seed.strip()
            or start.day != 1
            or (start.year, start.month) != (end.year, end.month)
            or start >= end
        ):
            raise ValueError("先在当月 1 日固定抽查规则")

    def _rank(self, group: HoldGroup, key: str = "") -> tuple[bytes, str]:
        # Domain, stratum and record are fixed before any findings are joined.
        salt = f"{RULE}|{self.frozen.astimezone(SHANGHAI):%Y-%m}|{self.seed}|{group}|"
        return sha256((salt + key).encode()).digest(), key

    def draw(self, rows: tuple[Candidate, ...]) -> Draw:
        seen: set[str] = set()
        buckets: dict[HoldGroup, list[str]] = {g: [] for g in GROUPS}
        waiting: Counter[HoldGroup] = Counter()
        for item in rows:
            if item.filed.utcoffset() is None or item.due.utcoffset() is None:
                raise ValueError("观察期需要时区")
            if item.filed > self.cutoff:
                continue
            if (
                not item.key.strip()
                or item.key in seen
                or item.group not in buckets
                or item.due <= item.filed
            ):
                raise ValueError("编号、放下原因或观察期异常")
            seen.add(item.key)
            if item.due > self.cutoff:
                waiting[item.group] += 1
            else:
                buckets[item.group].append(item.key)
        counts = tuple(
            AuditCount(group=g, eligible=len(buckets[g]), waiting=waiting[g]) for g in GROUPS
        )
        order = sorted(GROUPS, key=self._rank)
        for g in order:
            buckets[g].sort(key=lambda k, group=g: self._rank(group, k))
        selected: list[str] = []
        for i in range(LIMIT):
            for g in order:
                if len(buckets[g]) > i and len(selected) < LIMIT:
                    selected.append(buckets[g][i])
        return Draw(counts, tuple(selected))
