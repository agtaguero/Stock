"""Offline timing check for one fictional B-team buy plan. No orders or notifications."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Quote:
    # Seconds since the simulated order became active. The feed has verified
    # the session, instrument, price basis and freshness before this check.
    event_s: int
    visible_s: int
    ask_fen: int
    tradable: bool = True


@dataclass(frozen=True)
class Observation:
    label: str
    start_s: int | None
    status: str
    quote: Quote | None = None


def compare(
    quotes: tuple[Quote, ...],
    *,
    limit_fen: int,
    stop_s: int,
    phone_received_s: int | None,
    email_received_s: int | None,
) -> list[Observation]:
    """Replay evidence for one simulated order up to, but excluding, its stop time.

    Only confirmed receipts for the same order revision count. A provider
    accepting a message gives no receipt. Each row is an independent scenario.
    """
    receipts = [s for s in (phone_received_s, email_received_s) if s is not None]
    if limit_fen <= 0 or stop_s <= 0 or any(s < 0 for s in receipts):
        raise ValueError("Invalid order or receipt time")
    if any(q.visible_s < q.event_s or q.ask_fen <= 0 for q in quotes):
        raise ValueError("Invalid quote or visibility time")
    # Stable ties follow the recorded input sequence. Do not sort by exchange
    # time alone, as that could prefer a late packet unavailable at the time.
    visible = sorted(quotes, key=lambda q: q.visible_s)
    received = min(receipts, default=None)

    def observe(label: str, start: int | None) -> Observation:
        if start is None:
            return Observation(label, None, "送达未证实")
        if start >= stop_s:
            return Observation(label, start, "计划已失效")
        for q in visible:
            if q.visible_s >= stop_s:
                break
            if q.event_s > start and q.tradable and q.ask_fen <= limit_fen:
                return Observation(label, start, "候选报价", q)
        return Observation(label, start, "无合格报价")

    rows = [observe("B 队", 0)]
    for minutes in (1, 5, 15, 30):
        start = None if received is None else received + 60 * minutes
        rows.append(observe(f"+{minutes} 分钟", start))
    return rows


def example() -> list[Observation]:
    return compare(
        (
            Quote(1, 1, 2040),
            Quote(69, 71, 2030),  # Late arrival from before the one-minute cutoff.
            Quote(72, 72, 2051),  # Above limit.
            Quote(75, 75, 2045),
            Quote(311, 311, 2036),
            Quote(911, 911, 2048),
            Quote(1811, 1811, 2010),  # After cancellation.
        ),
        limit_fen=2050,
        stop_s=1500,
        phone_received_s=10,
        email_received_s=40,
    )


if __name__ == "__main__":
    print("虚构模拟委托 · 单位为秒和分/股 · 仅核对时点，不代表成交")
    print("情景\t起算秒\t状态\t可见秒\t卖一价\t相对团队差额")
    observations = example()
    reference = observations[0].quote
    for row in observations:
        q = row.quote
        print(
            row.label,
            row.start_s,
            row.status,
            q.visible_s if q else "—",
            q.ask_fen if q else "—",
            f"{q.ask_fen - reference.ask_fen:+d}" if q and reference else "—",
            sep="\t",
        )
