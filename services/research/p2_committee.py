"""Synthetic committee. The public read model contains only sealed conclusions.

This module has no clients, credentials, recipients, order API or live clock.
The cloud adapters check the archived B-SIX result, independent of the new
fictional filing. No investment conclusion is inferred from a fixture.
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal

from packages.contracts.pilot_research import CloudScenario
from services.market.instruments import SHANGHAI, is_session, local, next_session
from services.quant.pilot_study import WINDOWS, evaluate, replicate, require_fixture
from services.research.pilot_cloud import replay_cloud
from services.research.pilot_teams import WINDOW, Board, Seat, Team

SESSIONS = tuple(date(2027, 1, n) for n in range(1, 32) if is_session(date(2027, 1, n)))
type Reason = Literal["original", "correction", "quota_check", "timeout_check", "long_review"]
type Stage = Literal["open", "freeze", "review", "publish", "director"]
STAGES: tuple[Stage, ...] = ("open", "freeze", "review", "publish", "director")


def clock(day: int, stage: Stage) -> datetime:
    if type(day) is not int or not 1 <= day <= len(SESSIONS):
        raise ValueError("仅限已登记的二十个合成交易日")
    cutoff = datetime.combine(SESSIONS[day - 1], time(15, 20), SHANGHAI)
    return {
        "open": cutoff.replace(hour=9, minute=30),
        "freeze": cutoff,
        "review": cutoff + timedelta(minutes=10),
        "publish": cutoff + WINDOW,
        "director": cutoff + WINDOW + timedelta(minutes=2),
    }[stage]


@dataclass(frozen=True, slots=True)
class Filing:
    """One fictional disclosure series. Retries retain first receipt and revision."""

    revision: int
    amount_fen: int
    published: datetime | None
    received: datetime
    usable: datetime

    def __post_init__(self) -> None:
        if (
            type(self.revision) is not int
            or not 1 <= self.revision <= 99
            or type(self.amount_fen) is not int
            or abs(self.amount_fen) > 10**10
        ):
            raise ValueError("版本和金额须为范围内的整数")
        if local(self.received) > local(self.usable):
            raise ValueError("收到之前不能使用")
        if self.published is not None and local(self.published) > local(self.received):
            raise ValueError("收到早于公布，时钟待核")


def visible(items: tuple[Filing, ...], cutoff: datetime) -> Filing | None:
    """Filter on the individual version's clocks before inspecting conflicts."""
    seen: dict[int, Filing] = {}
    for f in items:
        if f.published is None or local(f.usable) > local(cutoff):
            continue
        old = seen.get(f.revision)
        if old and (old.published, old.amount_fen) != (f.published, f.amount_fen):
            raise ValueError("同一版有冲突，暂停封存")
        if not old or (f.usable, f.received) < (old.usable, old.received):
            seen[f.revision] = f
    return seen[max(seen)] if seen else None


def filing_fixture() -> tuple[Filing, ...]:
    first = clock(2, "freeze") - timedelta(minutes=8)
    after = clock(3, "freeze") + timedelta(minutes=40)
    original = Filing(1, 12000, first, first + timedelta(seconds=2), first + timedelta(seconds=4))
    revised = Filing(2, 8700, after, after + timedelta(seconds=5), clock(4, "freeze"))
    return original, original, original, revised, revised


def reason(day: int, revision: int, prior: int) -> Reason | None:
    if revision > prior:
        return "correction" if prior else "original"
    plans: dict[int, Reason] = {5: "quota_check", 6: "timeout_check", 20: "long_review"}
    return plans.get(day)


def _control(team: Team, task: Reason) -> CloudScenario:
    if task == "quota_check" and team in ("A", "B"):
        return "quota"
    if task == "timeout_check" and team == "C":
        return "timeout"
    return "normal"


def _opinion(seat: Seat, value: int, net: int, benchmark: int) -> str:
    if seat.team == "A":
        return f"本版金额 {value} 分，现金流证据不足，留待复核。"
    if seat.team == "B":
        return f"B-SIX 净值变动 {net} 基点，低于基准 {benchmark} 基点，保留失败版本。"
    if seat.team == "C":
        return "独立核验固定样本，不能将一次验证推广到新公告。"
    raise PermissionError("D 组不得代为签署")


def _review(day: int, task: Reason, amount: int, observed: datetime) -> dict:
    """A single, local barrier. A delayed wake never backdates a manager's seal."""
    cutoff = clock(day, "freeze")
    now = local(observed)
    if not clock(day, "review") <= now < clock(day, "publish"):
        raise ValueError("超过本轮签署窗口或尚未到时")
    a, b, c = Seat("A", "A-1", "openai"), Seat("B", "B-1", "openai"), Seat("C", "C-1", "deepseek")
    board = Board((a, b, c), cutoff=cutoff)
    board.advance(now)
    # Built-in D checker only rereads the existing B-SIX archive. Never grant
    # another holdout, another investment seat or a secondary model route.
    require_fixture(WINDOWS)
    lead, _ = evaluate(WINDOWS)
    replica = replicate(WINDOWS)
    if not (lead == replica and lead.excess < 0):
        raise ValueError("独立复核不符，暂停演练")
    for seat, note in (
        (a, "公告金额不等于经营现金流。"),
        (b, "扣费后不跑赢即失败。"),
        (c, "缺少独立观察期不能推广。"),
    ):
        board.challenge(seat, note)
    if task == "correction":
        board.transfer(b, "A", "用户演练转述提醒核对修订，受影响答卷单列。")

    private = {}
    sealed: dict[Team, str | None] = {}
    for seat in (a, b, c):
        mode = _control(seat.team, task)
        packet = replay_cloud(seat.provider, mode)
        if packet["localFallback"] or packet["spentFen"] or packet["externalRequests"]:
            raise PermissionError("只允许不外发的固定回执")
        ready = packet["status"] == "completed"
        decision = _opinion(seat, amount, lead.net, lead.benchmark) if ready else None
        if decision:
            board.seal(seat, decision)
        sealed[seat.team] = decision
        private[seat.team] = {
            "provider": seat.provider,
            "model": packet["model"],
            "status": packet["status"],
            "requests": packet["requests"],
            "pending": packet["pending"],
            "tokens": packet["usageTokens"],
            "intervened": not board.independent(seat),
        }
    # This receipt stays private to the journal. Do not advance a simulated
    # clock merely to read the other teams before the publication stage.
    return {"channels": private, "sealed": sealed, "dExcessBp": replica.excess}


def next_review(day: int) -> date:
    last = clock(day, "freeze").date()
    for _ in range(10):
        last = next_session(last)
    return last
