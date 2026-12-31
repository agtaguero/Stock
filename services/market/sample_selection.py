"""Local, point-in-time sample ordering for P2 exercises. No disclosure channel."""

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from fractions import Fraction

from services.market.instruments import local


@dataclass(frozen=True, slots=True)
class ScoreRevision:
    """An integer score from a frozen rule. None is an explicit pool removal."""

    identity: str  # stable listing identity, never a row index or temporary alias
    revision: int
    score: int | None
    published_at: datetime
    received_at: datetime
    available_at: datetime


@dataclass(frozen=True, slots=True)
class BlindScore:
    label: str
    score: int


@dataclass(frozen=True, slots=True)
class Selection:
    as_of: datetime
    limit: int
    ranking: tuple[ScoreRevision, ...]
    removed: tuple[ScoreRevision, ...]

    @property
    def selected(self) -> tuple[ScoreRevision, ...]:
        return self.ranking[: self.limit]

    @property
    def benchmark(self) -> tuple[tuple[str, Fraction], ...]:
        """Use the entire known active pool, in stable identity order."""
        size = len(self.ranking)
        return tuple((k, Fraction(1, size)) for k in sorted(row.identity for row in self.ranking))

    def blind(self, labels: Mapping[str, str]) -> tuple[BlindScore, ...]:
        """Project only selected scores after ranking. Never return the mapping."""
        if labels.keys() != {r.identity for r in self.selected}:
            raise ValueError("请为每个已选样本分配一个编号")
        known = {r.identity for r in (*self.ranking, *self.removed)}
        seen: set[str] = set()
        rows = []
        for row in self.selected:
            label = labels[row.identity]
            if (
                not isinstance(label, str)
                or not re.fullmatch(r"N[0-9]{4,6}", label)
                or label in seen
                or label in known
                or row.score is None
            ):
                raise ValueError("匿名编号格式不符、重复或与本地身份重合")
            seen.add(label)
            rows.append(BlindScore(label, row.score))
        return tuple(rows)


def select_as_of(rows: Iterable[ScoreRevision], *, as_of: datetime, limit: int) -> Selection:
    """Pick the latest visible revision per identity, before any masking.

    A higher version received late cannot rewrite an earlier cutoff. A late
    redelivery of a lower version cannot resurrect a withdrawn sample.
    """
    cutoff = local(as_of)
    if type(limit) is not int or limit < 1:
        raise ValueError("候选上限须为正整数")
    seen: dict[tuple[str, int], ScoreRevision] = {}
    current: dict[str, ScoreRevision] = {}
    for row in rows:
        available = local(row.available_at)
        if available > cutoff:
            continue
        if (
            not isinstance(row.identity, str)
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@./_-]{0,95}", row.identity)
            or type(row.revision) is not int
            or row.revision < 1
            or (row.score is not None and type(row.score) is not int)
            or not local(row.published_at) <= local(row.received_at) <= available
        ):
            raise ValueError("样本身份、版次、分数或可见时间有误")
        key = row.identity, row.revision
        if seen.setdefault(key, row) != row:
            raise ValueError("同一身份和版本存在不同记录")
        if row.identity not in current or row.revision > current[row.identity].revision:
            current[row.identity] = row

    pool = [r for r in current.values() if r.score is not None]
    removed = [r for r in current.values() if r.score is None]
    pool.sort(key=lambda r: (-(r.score or 0), r.identity))
    removed.sort(key=lambda r: r.identity)
    return Selection(cutoff, limit, tuple(pool), tuple(removed))
