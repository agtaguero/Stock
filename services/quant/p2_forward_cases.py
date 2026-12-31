"""Frozen synthetic inputs for the rolling B/D comparison. No orders or actual feeds."""

import json
from dataclasses import asdict, dataclass, replace
from datetime import date, datetime, time, timedelta
from hashlib import sha256
from typing import Literal

from services.market.instruments import SHANGHAI, next_session
from services.market.sample_selection import ScoreRevision, Selection


def at(day: date, hour: int, minute: int = 0, second: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute, second), SHANGHAI)


@dataclass(frozen=True, slots=True)
class Plan:
    version: int
    parent: int | None
    frozen: datetime
    margin_bp: int
    family: str = "B-OPEN/1"
    hypothesis: str = "收盘动量达到滚动参照门槛后，次日起两日的净收益严格跑赢同期基准。"
    signal: str = "15:20 取最高分，同分按标的升序，门槛取此前成熟三例收益均值向上取整加版本偏移。"
    window: str = "次日 09:30 生效，5 秒内可见、盘口不超过 3 秒，次个交易日正式收盘标记。"
    benchmark: str = "FWD-INDEX，逐窗同起止等权"
    failure: str = "有效区间少于四个记证据不足，净超额不大于零即失败。"
    symbols: tuple[str, ...] = ("FWD01", "FWD02", "FWD03")
    costs_bp: tuple[int, ...] = (15, 10)
    sensitivity_bp: tuple[int, ...] = (0, 14, 15, 25, 50)
    train_count: int = 3
    minimum: int = 4
    observation_size: int = 100
    capacity_pct: int = 10
    valid_until: datetime = at(date(2026, 6, 12), 16, 20)


# Separate planning check for a one-sided sign test. Bonferroni divides the
# nominal level across all registered variants, including failures and gaps.
SIGN_FAMILY_ALPHA_BP = 500

PLANS = (
    Plan(1, None, at(date(2025, 12, 30), 16), 0),
    Plan(2, 1, at(date(2025, 12, 31), 16), 5),
)


@dataclass(frozen=True, slots=True)
class Calibration:
    """A separate development index observed from one open to the following close."""

    day: date
    opening_fen: int
    closing_fen: int
    available: datetime


def _label(raw: str, closing_fen: int) -> Calibration:
    day = date.fromisoformat(raw)
    return Calibration(day, 10_000, closing_fen, at(next_session(day), 15, 0, 5))


TRAINING = (
    _label("2026-01-07", 10_045),
    _label("2026-01-21", 10_055),
    _label("2026-02-25", 10_050),
    _label("2026-03-09", 10_060),
    _label("2026-03-24", 10_070),
    _label("2026-03-31", 10_055),
    _label("2026-04-14", 10_040),
)


@dataclass(frozen=True, slots=True)
class Interval:
    symbol: str
    first: date
    last: date

    def intersects(self, other: "Interval") -> bool:
        return self.symbol == other.symbol and self.first <= other.last and other.first <= self.last


# At final disclosure this interval was already known to the family. It is not
# a screening input and is never counted as a fresh out-of-sample observation.
PRIOR = (Interval("FWD01", date(2026, 3, 3), date(2026, 3, 4)),)


@dataclass(frozen=True, slots=True)
class Opening:
    symbol: str
    event: datetime
    received: datetime
    available: datetime
    status: Literal["normal", "suspended", "unknown"]
    official: bool
    sellers: int | None
    matched: int | None
    price_fen: int | None
    index_fen: int | None
    basis: str = "raw"


@dataclass(frozen=True, slots=True)
class Mark:
    symbol: str
    event: datetime
    available: datetime
    official: bool
    price_fen: int | None
    index_fen: int | None
    basis: str = "raw"


@dataclass(frozen=True, slots=True)
class Fold:
    """The scorer receives only day and scores. Opening and mark are revealed later."""

    day: date
    scores: tuple[ScoreRevision, ...]
    opening: Opening | None
    mark: Mark | None


def _fold(
    raw: str,
    name: str,
    scores: tuple[int, int, int],
    prices: tuple[int, int, int, int] = (2500, 2510, 5000, 5050),
    *,
    exception: str = "",
) -> Fold:
    day = date.fromisoformat(raw)
    published = at(day, 15)
    received = published + timedelta(seconds=2)
    available = published + timedelta(seconds=5)
    revisions = tuple(
        ScoreRevision(symbol, 1, score, published, received, available)
        for symbol, score in zip(PLANS[0].symbols, scores, strict=True)
    )
    first = next_session(day)
    last = next_session(first)
    start = at(first, 9, 30)
    quote = Opening(
        name,
        start + timedelta(seconds=1),
        start + timedelta(seconds=2),
        start + timedelta(seconds=3),
        "normal",
        True,
        100,
        1_000,
        prices[0],
        prices[2],
    )
    close = Mark(name, at(last, 15), at(last, 15, 0, 5), True, prices[1], prices[3])
    if exception == "later_revision":
        # Just beyond the signal cutoff, FWD03 would displace FWD01.
        revisions += (
            replace(
                revisions[2],
                revision=2,
                score=999,
                published_at=at(day, 15, 19, 58),
                received_at=at(day, 15, 20),
                available_at=at(day, 15, 20) + timedelta(microseconds=1),
            ),
        )
    elif exception == "suspended":
        quote = replace(quote, status="suspended", sellers=None, matched=None, price_fen=None)
    elif exception == "unknown":
        quote = replace(quote, status="unknown")
    elif exception == "missing":
        return Fold(day, revisions, None, None)
    elif exception == "simultaneous":
        quote = replace(quote, event=start)
    elif exception == "stale":
        quote = replace(quote, available=start + timedelta(seconds=6))
    elif exception == "capacity":
        quote = replace(quote, matched=999)
    elif exception == "one_sided":
        quote = replace(quote, sellers=0)
    elif exception == "unconfirmed":
        close = replace(close, official=False)
    elif exception:
        raise ValueError("未知冻结样例")
    return Fold(day, revisions, quote, close)


# The quoted identity is pinned independently of the winner of the score sort.
# Raw prices in fen: stock open, later close, index open, later close.
# The first four usable legs deliberately include a loss. No price is inferred
# from a later daily bar when an opening event is missing or unusable.
FOLDS = (
    _fold("2026-03-02", "FWD01", (62, 42, 40)),
    _fold(
        "2026-03-06", "FWD01", (56, 41, 40), (2500, 2550, 5000, 5075), exception="later_revision"
    ),
    _fold("2026-03-09", "FWD01", (59, 38, 47)),
    _fold("2026-03-16", "FWD02", (51, 58, 44), (4000, 3960, 5000, 4975)),
    _fold("2026-03-27", "FWD03", (57, 50, 65), (5000, 5060, 6000, 6060)),
    _fold("2026-04-03", "FWD01", (62, 62, 55), (2000, 2028, 10000, 10100)),
    _fold("2026-04-10", "FWD02", (42, 82, 61), exception="suspended"),
    _fold("2026-04-17", "FWD03", (64, 54, 78), exception="unknown"),
    _fold("2026-04-24", "FWD01", (80, 50, 48), exception="missing"),
    _fold("2026-04-30", "FWD02", (39, 90, 33), exception="simultaneous"),
    _fold("2026-05-08", "FWD03", (46, 53, 75), exception="stale"),
    _fold("2026-05-15", "FWD01", (70, 50, 44), exception="capacity"),
    _fold("2026-05-22", "FWD02", (48, 70, 52), exception="one_sided"),
    _fold("2026-05-29", "FWD03", (55, 60, 77), exception="unconfirmed"),
    _fold("2026-06-05", "FWD01", (49, 49, 41)),
)


def fingerprint(value: object) -> str:
    data = json.dumps(value, default=str, sort_keys=True, separators=(",", ":")).encode()
    return sha256(data).hexdigest()


def decision_fingerprint(plan: Plan, pool: Selection, training: tuple[Calibration, ...]) -> str:
    return fingerprint((asdict(plan), asdict(pool), [asdict(row) for row in training]))


def registration(plan: Plan, days: tuple[date, ...]) -> str:
    """Only parameters and validation dates. No future labels or outcomes."""
    return fingerprint((asdict(plan), days))


# Both variants were stipulated before evaluation. Changed parameters, optional
# dates or revised windows need a different study registration.
REGISTERED = (
    "3249a7770c1fe0776632cd4a057826ddda672ae95bfc4ac8190e8bd2f3f50b1f",
    "2a79035013e284fa09ece106bec80410df02595cb31f9ae7744e4a125a09eebc",
)
