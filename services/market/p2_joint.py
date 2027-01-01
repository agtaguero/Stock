"""Two local, completed-day trade clock exports on one fixed grid.

Deliberately separate board, source and time checks from any permission.
No raw row or identifying information is serialised. No fallback price.
"""

from collections import Counter
from datetime import datetime

from .export_table import TableError
from .instruments import SHANGHAI, local
from .p2_freshness import RULES, WINDOWS, DayReading, Trace, evaluate_day

PARTS = (
    "neither",
    "left_only",
    "right_only",
    "different_reference",
    "left_newer",
    "right_newer",
    "price_difference",
    "equal",
)


def _bucket(left: DayReading | None, right: DayReading | None) -> str:
    if left is None:
        return "neither" if right is None else "right_only"
    if right is None:
        return "left_only"
    if left.reference != right.reference:
        return "different_reference"
    if left.event is None or right.event is None:
        raise TableError("合格记录缺少成交时刻，请重新核对。")
    if left.event != right.event:
        return "left_newer" if left.event > right.event else "right_newer"
    return "equal" if left.price == right.price else "price_difference"


def _measure(
    left: list[DayReading | None], right: list[DayReading | None], step: int, sizes: list[int]
) -> dict:
    slots = iter(zip(left, right, strict=True))
    total: Counter[str] = Counter()
    spans = []
    gap = longest = elapsed = 0
    morning_seconds = 60 * (WINDOWS[0][1] - WINDOWS[0][0])

    for due in sizes:
        if elapsed == morning_seconds:
            gap = 0
        partial: Counter[str] = Counter()
        run = peak = 0
        for _ in range(due):
            key = _bucket(*next(slots))
            partial[key] += 1
            gap = gap + 1 if key == "neither" else 0
            run = run + 1 if key == "neither" else 0
            longest = max(longest, gap)
            peak = max(peak, run)
        elapsed += step * due
        total.update(partial)
        spans.append({k: partial[k] for k in PARTS} | {"longest": peak})
    if next(slots, None) is not None:
        raise TableError("两路检查点数不符。")
    return {
        "step": step,
        "total": {k: total[k] for k in PARTS} | {"longest": longest},
        "spans": spans,
    }


def compare(left: bytes, right: bytes, *, now: datetime | None = None) -> dict:
    clock = local(now) if now is not None else datetime.now(SHANGHAI)
    traces: list[Trace] = []
    scopes = []
    reports = []
    for label, data in (("甲", left), ("乙", right)):
        trace: Trace = {step: [] for step, _ in RULES}
        try:
            report, scope = evaluate_day(data, clock, trace)
        except TableError as exc:
            raise TableError(f"{label}表，{exc}") from None
        traces.append(trace)
        scopes.append(scope)
        reports.append(report)
    ((a, share), day), ((b, other), second) = scopes
    if a == b:
        raise TableError("请使用不同的来源编号，不能用同一路重复对照。")
    if share != other or day != second:
        raise TableError("请用同一只沪深 A 股、同一交易日的两份文件。")
    profiles = [
        _measure(
            traces[0][step],
            traces[1][step],
            step,
            [r["due"] for r in reports[0]["profiles"][i]["spans"]],
        )
        for i, (step, _) in enumerate(RULES)
    ]
    if now is None and datetime.now(SHANGHAI) < clock:
        raise TableError("本机时钟回退，请检查后重试。")
    return {"left": reports[0], "right": reports[1], "profiles": profiles}
