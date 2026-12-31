"""Frozen B-TEST order, disconnected from all studies, real symbols and accounts."""

from datetime import datetime, timedelta

from packages.contracts.pilot import PilotDelay, PilotEvent
from services.following.delay import Quote, compare

OPEN = datetime(2025, 12, 30, 9, 30)
STOP = 1_500
LIMIT = 2_050
SHARES = 1_400
SYMBOL = "TEST19"
VERSION = "B-TEST / 1.0"
# A sample of vetted asks, including counterexamples. Never infer a fill from this tape.
TAPE = (
    Quote(1, 1, 2040),
    Quote(69, 71, 2030),
    Quote(70, 71, 2020),  # Unknown within-second ordering.
    Quote(71, 71, 2010, False),
    Quote(72, 72, 2051),
    Quote(75, 75, 2045),
    Quote(311, 311, 2036),
    Quote(911, 911, 2048),
    Quote(1499, 1500, 2000),  # Visible only after withdrawal.
    Quote(1811, 1811, 2010),
)


def clock(seconds: int) -> str:
    return (OPEN + timedelta(seconds=seconds)).strftime("%H:%M:%S")


def offsets(phone: int | None, email: int | None) -> list[PilotDelay]:
    rows = compare(
        TAPE, limit_fen=LIMIT, stop_s=STOP, phone_received_s=phone, email_received_s=email
    )
    baseline = rows[0].quote
    result: list[PilotDelay] = []
    for row in rows:
        q = row.quote
        result.append(
            PilotDelay(
                label=row.label,
                status=row.status,
                start=clock(row.start_s) if row.start_s is not None else None,
                visible=clock(q.visible_s) if q else None,
                askFen=q.ask_fen if q else None,
                differenceFen=q.ask_fen - baseline.ask_fen if q and baseline else None,
            )
        )
    return result


def opened(run: int) -> list[PilotEvent]:
    plan = f"B{run}-P1"
    return [
        PilotEvent(
            id=plan,
            original=None,
            version=1,
            kind="plan",
            time=clock(-60),
            title="模拟计划封存 · 尚未委托",
            detail="模拟目标从 0 调至 1,400 股，须再经风险检查。预告不启动延迟计时。",
            filledShares=0,
            cancelledShares=0,
            remainingShares=0,
            averageFen=None,
            deliveries=[],
        ),
        PilotEvent(
            id=f"B{run}-O1",
            original=plan,
            version=1,
            kind="order",
            time=clock(0),
            title="模拟买入委托生效 · 尚未成交",
            detail="限价 20.50 元，委托 1,400 股。最迟 09:55:00 失效。",
            filledShares=0,
            cancelledShares=0,
            remainingShares=SHARES,
            averageFen=None,
            deliveries=[],
        ),
    ]


def finished(run: int, *, expire: bool) -> list[PilotEvent]:
    # The two fills are input facts. No matching or broker API exists in this service.
    events = []
    total = cost = 0
    parent = f"B{run}-O1"
    if not expire:
        for i, (shares, fen, second) in enumerate(((300, 2040, 960), (400, 2047, 963)), 1):
            if shares <= 0 or fen > LIMIT or total + shares > SHARES:
                raise ValueError("模拟成交超出原委托")
            cost += shares * fen
            total += shares
            label = "建仓" if i == 1 else "加仓"
            events.append(
                PilotEvent(
                    id=f"B{run}-F{i}",
                    original=parent,
                    version=1,
                    kind="fill",
                    time=clock(second),
                    title=f"模拟部分成交 · {label}",
                    detail=f"本笔 {shares:,} 股 × {fen // 100}.{fen % 100:02} 元，模拟持仓 {total:,} 股。"
                    + ("连续两笔合并提醒。" if i == 2 else "保留逐笔记录。"),
                    filledShares=total,
                    cancelledShares=0,
                    remainingShares=SHARES - total,
                    averageFen=cost // total,
                    deliveries=[],
                )
            )
    remaining = SHARES - total
    events.append(
        PilotEvent(
            id=f"B{run}-{'X' if expire else 'C'}1",
            original=parent,
            version=1,
            kind="expire" if expire else "cancel",
            time=clock(STOP),
            title="模拟委托过期 · 未成交" if expire else "模拟撤单 · 保留部分成交",
            detail=(
                f"有效期结束，未成交的 {remaining:,} 股"
                + ("失效。" if expire else "已撤销。")
                + f"模拟持仓 {total:,} 股。"
            ),
            filledShares=total,
            cancelledShares=remaining,
            remainingShares=0,
            averageFen=cost // total if total else None,
            deliveries=[],
        )
    )
    return events


def correction(event: PilotEvent) -> PilotEvent:
    return PilotEvent(
        id=event.id + "-R2",
        original=event.id,
        version=2,
        kind="correct",
        time=clock(STOP + 60),
        title="更正原模拟通知 · 不改变成交",
        detail=f"原记录 {event.id} 补充终止依据为计划有效期届满。旧操作提示已失效。",
        filledShares=event.filledShares,
        cancelledShares=event.cancelledShares,
        remainingShares=0,
        averageFen=event.averageFen,
        deliveries=[],
    )
