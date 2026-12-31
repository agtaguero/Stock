"""In-memory authority for the archived, synthetic team comparison.

No caller-supplied names grant access. Core issues opaque seats for one board,
and only the manager holding that exact seat can read its private material.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.quant.pilot_study import CUTOFF, WINDOWS, Window, replicate

type Team = Literal["A", "B", "C", "D"]
type Purpose = Literal["notes", "search", "cache", "export"]
WINDOW = timedelta(minutes=28)
T1 = CUTOFF + WINDOW


@dataclass(frozen=True, slots=True, eq=False)
class Seat:
    team: Team
    term: str
    provider: CloudProvider

    def __post_init__(self) -> None:
        allowed = ("deepseek", "qwen") if self.team == "C" else ("openai",)
        if self.team not in ("A", "B", "C", "D") or not self.term or self.provider not in allowed:
            raise ValueError("团队、经理任期或独立模型通道不符")


@dataclass(frozen=True, slots=True)
class Seal:
    decision: str
    at: datetime


@dataclass(frozen=True, slots=True)
class Intervention:
    source: Team
    recipient: Team
    summary: str
    at: datetime
    until: datetime


class Board:
    def __init__(self, seats: tuple[Seat, ...], *, cutoff: datetime = CUTOFF):
        if cutoff.utcoffset() is None:
            raise ValueError("封存时间须带时区")
        self._seats: dict[Team, Seat] = {s.team: s for s in seats}
        if len(self._seats) != len(seats):
            raise ValueError("同一团队不能重复签署")
        self._notes: dict[Team, str] = {}
        self._sealed: dict[Team, Seal] = {}
        self._events: list[Intervention] = []
        self._now = cutoff
        self._deadline = cutoff + WINDOW

    @property
    def deadline(self) -> datetime:
        return self._deadline

    def advance(self, now: datetime) -> None:
        if now.utcoffset() is None or now < self._now:
            raise ValueError("时间不能倒退")
        self._now = now

    def _check(self, seat: Seat) -> Team:
        if self._seats.get(seat.team) is not seat:
            raise PermissionError("不是本轮受控经理")
        return seat.team

    def challenge(self, seat: Seat, note: str) -> None:
        team = self._check(seat)
        if self._now >= self._deadline or team in self._notes or not note.strip():
            raise ValueError("反方先独立登记，截止后不能追补")
        self._notes[team] = note

    def read(self, seat: Seat, owner: Team, purpose: Purpose) -> str | None:
        if self._check(seat) != owner or purpose not in ("notes", "search", "cache", "export"):
            raise PermissionError("私有材料禁止跨队检索、缓存或导出")
        return self._notes.get(owner)

    def transfer(self, seat: Seat, source: Team, summary: str) -> None:
        """Record human intervention without retrieving another team's private note."""
        destination = self._check(seat)
        if source == destination or source not in self._seats or self._now >= self._deadline:
            raise ValueError("干预只标记本轮截止前的跨队转述")
        if destination in self._sealed:
            raise ValueError("意见已经封存，转述须另记下一轮")
        if not summary.strip() or len(summary) > 120:
            raise ValueError("需提供简短转述摘要")
        self._events.append(Intervention(source, destination, summary, self._now, self._deadline))

    def interventions(self, seat: Seat) -> tuple[Intervention, ...]:
        team = self._check(seat)
        return tuple(event for event in self._events if event.recipient == team)

    def independent(self, seat: Seat) -> bool:
        return not self.interventions(seat)

    def seal(self, seat: Seat, decision: str) -> None:
        team = self._check(seat)
        if team == "D" or self._now >= self._deadline or team not in self._notes:
            raise PermissionError("须先登记反证并由本队经理在截止前封存")
        if team in self._sealed or not decision.strip():
            raise ValueError("封存后不得改写")
        self._sealed[team] = Seal(decision, self._now)

    def publish(self) -> dict[Team, Seal | None]:
        if self._now < self._deadline:
            raise PermissionError("未到封存截止时间，不能查看对手意见")
        return {team: self._sealed.get(team) for team in self._seats if team != "D"}


def _c_review(windows: tuple[Window, ...]) -> str:
    # A separate mandate, using only the original synthetic facts.
    if any(w.signal.volume * 5 < 3 * sum(w.signal.preceding) for w in windows):
        return "六例未全部达到三倍量，自主保持观察。"
    return "需补充流动性证据，保持观察。"


def team_archive(study: dict, reads: int, blocked: bool) -> tuple[list[dict], dict]:
    a, b, c, d = seats = (
        Seat("A", "A-1", "openai"),
        Seat("B", "B-1", "openai"),
        Seat("C", "C-1", "deepseek"),
        Seat("D", "D-1", "openai"),
    )
    board = Board(seats)
    board.challenge(a, "纯量价不能证明收入改善。")
    board.challenge(b, "若扣费后未超过基准即失败。")
    board.challenge(c, "量能不足三倍时不采纳。")
    board.challenge(d, "复算差异或已见区间不能算新证据。")
    board.advance(CUTOFF + timedelta(minutes=6))
    board.seal(a, "未提供经营现金流证据，继续观察。")
    try:
        board.read(c, "A", "cache")
    except PermissionError:
        denied = True
    else:
        raise ValueError("私有判断发生泄漏")
    board.advance(CUTOFF + timedelta(minutes=12))
    board.seal(c, _c_review(WINDOWS))
    board.advance(CUTOFF + timedelta(minutes=23))
    board.seal(b, f"扣费后落后基准 {-study['excessBp']} 个基点，未过线。")
    board.advance(T1)
    sealed = board.publish()
    # D was allowed to reproduce the first disclosure, never to open a new holdout.
    audit = replicate(WINDOWS)
    matched = (audit.gross, audit.cost, audit.net, audit.benchmark) == (
        study["grossBp"],
        study["costBp"],
        study["netBp"],
        study["benchmarkBp"],
    )
    if not matched:
        raise ValueError("D 队无法独立复现")
    roles = {"A": "基本面", "B": "量化与交易", "C": "自主综合", "D": "实验室"}
    teams: list[dict] = []
    for seat in (a, b, c):
        item = sealed[seat.team]
        teams.append(
            dict(
                team=seat.team,
                role=roles[seat.team],
                provider=seat.provider,
                status="sealed" if item else "absent",
                decision=item.decision if item else "未按时封存。",
                sealedAt=item.at.isoformat() if item else None,
            )
        )
    teams.append(
        dict(
            team=d.team,
            role=roles["D"],
            provider=d.provider,
            status="reproduced",
            decision="独立金额复算一致。仅作实验，主账户配置为零。",
            sealedAt=(T1 + timedelta(minutes=2)).isoformat(),
        )
    )
    return teams, dict(
        cIndependent=board.independent(c) and c.provider != "openai",
        dReproduced=matched,
        reuseBlocked=blocked,
        holdoutReads=reads,
        privateReadBlocked=denied,
        disclosureAt=T1.isoformat(),
    )
