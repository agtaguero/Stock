"""Exact arithmetic for the fictional chief investment officer exercise.

Five *fictional* names suffice for both worked examples. The stock and cash
vectors have different types from institutional budgets. There is no order,
notification, pricing client or account connection here.
"""

from dataclasses import dataclass
from fractions import Fraction
from typing import Literal

from services.simulation.p2_execution import LOT, MAXIMUM, lots_for

BPS = 10_000
TRANSFER_LIMIT = 500
NAMES = ("甲", "乙", "丙", "丁", "戊")
MANAGERS = ("A", "B", "C")
type Team = Literal["A", "B", "C"]


def _number(value: int, ceiling: int = MAXIMUM, minimum: int = 0) -> int:
    if type(value) is not int or not minimum <= value <= ceiling:
        raise ValueError("金额、股数和基点必须是范围内的整数")
    return value


def _full(weights: tuple[int, ...], cash: int, width: int, ceiling: int):
    if type(weights) is not tuple or len(weights) != width:
        raise ValueError("须提交完整且顺序固定的目标")
    if sum(_number(w, ceiling) for w in weights) + _number(cash, BPS) != BPS:
        raise ValueError("含现金的权重须合计一万基点")


@dataclass(frozen=True, slots=True)
class Budget:
    """A/B/C and reserve, in bp. D and incubating teams have no slot."""

    teams: tuple[int, int, int]
    cash: int

    def __post_init__(self):
        _full(self.teams, self.cash, len(MANAGERS), 5000)

    def transfer(self, other: "Budget") -> int:
        # Include institutional cash on both legs of every transfer.
        return (
            sum(abs(x - y) for x, y in zip(self.teams, other.teams, strict=True))
            + abs(self.cash - other.cash)
        ) // 2

    def reduce(self, other: "Budget") -> int:
        """Independent risk action may release budget into institutional cash only."""
        if (
            any(a < b for a, b in zip(self.teams, other.teams, strict=True))
            or self.cash >= other.cash
        ):
            raise PermissionError("紧急减险只能释放至现金")
        return other.cash - self.cash


@dataclass(frozen=True, slots=True)
class Target:
    stocks: tuple[int, ...]
    cash: int

    def __post_init__(self):
        _full(self.stocks, self.cash, len(NAMES), 2000)


@dataclass(frozen=True, slots=True)
class Exposure:
    """Exact fractions of one bp. Avoid rounding up stock weights or losing reserve."""

    stocks: tuple[Fraction, ...]
    cash: Fraction

    def __post_init__(self):
        if (
            type(self.stocks) is not tuple
            or len(self.stocks) != len(NAMES)
            or any(type(w) is not Fraction or w < 0 for w in (*self.stocks, self.cash))
            or sum(self.stocks) + self.cash != BPS
        ):
            raise ValueError("风险检查后须保持资金守恒")


@dataclass(frozen=True, slots=True)
class Limits:
    # Independent test limits cannot be relaxed by a team or by the director.
    industries: tuple[int | None, ...] = (1, 1, 2, 2, 1)
    stock: int = 1000
    industry: int = 3500
    invested: int = 9500

    def __post_init__(self):
        if type(self.industries) is not tuple or len(self.industries) != len(NAMES):
            raise ValueError("缺行业名录")
        for industry in self.industries:
            if industry is not None:
                _number(industry, len(NAMES), 1)
        _number(self.stock, 1500)
        _number(self.industry, 3500)
        _number(self.invested, 9500)


@dataclass(frozen=True, slots=True)
class Combined:
    raw: Exposure
    by_name: Exposure
    by_industry: Exposure
    limited: Exposure


def _to_cash(before: Exposure, after: tuple[Fraction, ...]) -> Exposure:
    if any(a > b for a, b in zip(after, before.stocks, strict=True)):
        raise ValueError("裁剪的权重不应转给其他股票")
    return Exposure(after, Fraction(BPS) - sum(after))


def _ratio(amount: Fraction, cap: int) -> Fraction:
    return Fraction(cap) / amount if amount > cap else Fraction(1)


def combine(budget: Budget, targets: tuple[Target | None, ...], limits: Limits) -> Combined:
    if type(targets) is not tuple or len(targets) != len(MANAGERS):
        raise ValueError("团队目标数不符")
    if type(budget) is not Budget or type(limits) is not Limits:
        raise ValueError("配置或风控输入不完整")
    stocks = [Fraction(0) for _ in NAMES]
    cash = Fraction(budget.cash)
    for w, target in zip(budget.teams, targets, strict=True):
        if not w:
            continue
        if type(target) is not Target:
            raise PermissionError("缺少正权重团队完整目标，冻结常规再平衡")
        cash += Fraction(w * target.cash, BPS)
        for i, bp in enumerate(target.stocks):
            stocks[i] += Fraction(w * bp, BPS)
    raw = Exposure(tuple(stocks), cash)
    by_name = _to_cash(raw, tuple(min(x, Fraction(limits.stock)) for x in stocks))
    sums: dict[int, Fraction] = {}
    for group, weight in zip(limits.industries, by_name.stocks, strict=True):
        if group is None:
            if weight:
                raise PermissionError("正目标缺少行业归属，冻结常规再平衡")
            continue
        sums[group] = sums.get(group, Fraction(0)) + weight
    by_industry = _to_cash(
        by_name,
        tuple(
            w * _ratio(sums[group], limits.industry) if group is not None else Fraction(0)
            for group, w in zip(limits.industries, by_name.stocks, strict=True)
        ),
    )
    ratio = _ratio(Fraction(BPS) - by_industry.cash, limits.invested)
    limited = _to_cash(by_industry, tuple(w * ratio for w in by_industry.stocks))
    return Combined(raw, by_name, by_industry, limited)


@dataclass(frozen=True, slots=True)
class Unsettled:
    """Only pending *buy* quantity known to be live on this version can be netted."""

    identifier: int
    name: str
    shares: int
    version: int
    state: Literal["open_buy", "open_sell", "cancel_requested", "unknown"]

    def __post_init__(self):
        _number(self.identifier, minimum=1)
        if self.name not in NAMES:
            raise ValueError("仅限虚构标的")
        _number(self.shares, minimum=1)
        _number(self.version, minimum=1)
        if self.state not in ("open_buy", "open_sell", "cancel_requested", "unknown"):
            raise ValueError("未知未决状态")


def remaining_capacity(
    limited: Exposure,
    name: str,
    *,
    version: int,
    nav_fen: int,
    reference_fen: int,
    held: int,
    free_fen: int,
    pending: tuple[Unsettled, ...] = (),
) -> int | None:
    """One-name diagnostic. Free cash is *after* prior reservations. Never a trade."""
    _number(version, minimum=1)
    _number(nav_fen, minimum=1)
    _number(reference_fen, minimum=1)
    _number(held)
    _number(free_fen, nav_fen)
    if name not in NAMES or type(limited) is not Exposure or type(pending) is not tuple:
        raise ValueError("仅限虚构标的及已核清单")
    shares = limited.stocks[NAMES.index(name)] * nav_fen // (reference_fen * BPS)
    unique: dict[int, Unsettled] = {}
    for p in pending:
        if (
            type(p) is not Unsettled
            or p.name != name
            or p.version != version
            or p.state != "open_buy"
            or unique.setdefault(p.identifier, p) != p
        ):
            return None
    need = shares - held - sum(p.shares for p in unique.values())
    if pending and need < 0:
        return None
    return min(max(0, need) // LOT * LOT, lots_for(free_fen, reference_fen))
