"""Recompute the archived 2026-12-27 examples. No current prices or account data."""

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal


@dataclass(frozen=True)
class Work:
    role: str
    original: str
    alternative: str | None
    batch: int | None
    daily: int
    holiday: int
    peak: int
    inputs: int
    outputs: int

    @property
    def count(self) -> int:
        return self.daily * 21 + self.holiday * 9


WORK = (
    Work("公共整理", "flash", "luna", 4, 26, 8, 20, 8000, 600),
    Work("A 取证", "plus", "terra", 3, 9, 4, 3, 24000, 2400),
    Work("A 定稿", "plus", "sol", 3, 6, 2, 2, 24000, 2400),
    Work("B 开发", "glm", "sol", 1, 15, 8, 3, 16000, 4000),
    Work("C 决策", "pro", None, None, 15, 6, 10, 12000, 2500),
    Work("D 复现", "pro", "sol", 2, 8, 6, 0, 20000, 5000),
    Work("D 审查", "pro", "astra", 2, 2, 2, 0, 20000, 5000),
    Work("A、B 反方", "pro", None, None, 7, 1, 2, 12000, 1800),
    Work("C、D 反方", "plus", None, None, 8, 2, 2, 12000, 1800),
    Work("总监", "kimi", "astra", 1, 4, 1, 1, 20000, 3000),
)
# Price per million input/output tokens, peak multiplier, exchange assumption in CNY.
RATES = {
    "flash": ("1", "4", 2, "1"),
    "pro": ("4.5", "13.5", 2, "1"),
    "plus": ("2", "8", 1, "1"),
    "glm": ("8", "28", 1, "1"),
    "kimi": ("13", "68", 1, "1"),
    "luna": ("0.10", "0.5", 1, "7.2"),
    "terra": ("1", "5", 1, "7.2"),
    "sol": ("2", "10", 1, "7.2"),
    "astra": ("8", "40", 1, "7.2"),
}


def estimate(
    batch: int,
    fraction: Decimal = Decimal(1),
    *,
    paid_alternative: bool = False,
    rates: dict[str, tuple[str, str, int, str]] = RATES,
) -> tuple[int, Decimal | None]:
    if not 0 <= batch <= 4 or not 0 <= fraction <= 1:
        raise ValueError("未知的覆盖范围")
    selected = [w for w in WORK if w.batch is not None and w.batch <= batch]
    count = sum(w.count for w in selected)
    total = Decimal(0)
    for work in WORK:
        for model, portion in (
            (work.original, 1 - fraction if work in selected else Decimal(1)),
            (work.alternative, fraction if work in selected and paid_alternative else Decimal(0)),
        ):
            if not portion:
                continue
            if model is None or model not in rates:
                return count, None
            inputs, outputs, peak, fx = rates[model]
            weighted = work.count + 21 * work.peak * (peak - 1)
            total += (
                portion
                * weighted
                * (work.inputs * Decimal(inputs) + work.outputs * Decimal(outputs))
                * Decimal(fx)
                / 1_000_000
            )
    return count, total.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


if __name__ == "__main__":
    print("存档试算，非报价。每月总请求", sum(w.count for w in WORK))
    for i in range(5):
        count, amount = estimate(i)
        print(f"第 {i} 档 · 选中 {count} 次 · 其余 {amount} 元")
    print("推荐岗位半覆盖", estimate(3, Decimal("0.5"))[1], "元")
    print("推荐岗位走付费对照", estimate(3, paid_alternative=True)[1], "元")
