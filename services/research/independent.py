"""A single manager comparison. No credentials, cash balances or order methods."""

from datetime import datetime, time

from packages.contracts.intake import (
    CouncilMemo,
    RuleReceipt,
    TeamPosition,
    TeamRound,
    TeamViewpoint,
)
from services.market.instruments import SHANGHAI
from services.simulation.p2_allocation import Limits

from .pilot_teams import WINDOW, Board, Seal, Seat, Team

FIXTURE_LIMITS = Limits(stock=1200)


def _time(t: datetime) -> str:
    return t.astimezone(SHANGHAI).strftime("%H:%M:%S")


def _in_session(t: datetime) -> bool:
    return (
        t.utcoffset() is not None
        and not t.microsecond
        and time(9, 30) <= t.astimezone(SHANGHAI).time() <= time(17, 20)
    )


class Comparison:
    """Time advances only through the local authority. A presentation is read-only.

    Board holds pre-deadline content. Until publish() succeeds this layer
    can only report presence and timestamps. Late material is a separate
    receipt, never used to reconstruct an opinion for a closed window.
    """

    def __init__(
        self,
        topic: str,
        participants: tuple[Seat, ...],
        frozen: datetime,
        *,
        limits: Limits = FIXTURE_LIMITS,
    ):
        self._board = Board(participants, cutoff=frozen)
        self._seats = {s.team: s for s in participants}
        if (
            not _in_session(frozen)
            or not _in_session(self._board.deadline)
            or not topic.strip()
            or type(limits) is not Limits
            or not participants
            or "D" in self._seats
            or frozen.astimezone(SHANGHAI).date() != (frozen + WINDOW).astimezone(SHANGHAI).date()
        ):
            raise ValueError("同日比较只纳入参与本题的经理")
        self._topic = topic
        self._frozen = self._now = frozen
        self._submissions: dict[Team, datetime] = {}
        self._late: dict[Team, Seal] = {}
        self._limit = limits.stock
        self._proposed: dict[Team, int] = {}
        self._checked: dict[Team, RuleReceipt] = {}
        self._memos: list[CouncilMemo] = []

    @property
    def deadline(self) -> datetime:
        return self._board.deadline

    def advance(self, at: datetime) -> None:
        if (
            not _in_session(at)
            or at.astimezone(SHANGHAI).date() != self._frozen.astimezone(SHANGHAI).date()
        ):
            raise ValueError("当日档案不接受跨日时钟")
        self._board.advance(at)
        self._now = at

    def challenge(self, seat: Seat, counter: str) -> None:
        self._board.challenge(seat, counter)

    def submit(self, seat: Seat, view: TeamViewpoint) -> None:
        counter = self._board.read(seat, seat.team, "notes")
        if (
            not counter
            or counter != view.counter
            or not all(
                s.strip()
                for s in (
                    view.intent,
                    view.basis,
                    view.nextReview,
                    view.horizon,
                    view.evidence,
                    view.invalidated,
                )
            )
            or (view.stance == "raise") != (view.requestedBp is not None)
            or (
                view.requestedBp is not None
                and (type(view.requestedBp) is not int or not 1 <= view.requestedBp <= 10000)
            )
        ):
            raise ValueError("须保留事先封存的独立反证")
        if seat.team in self._submissions or seat.team in self._late:
            raise ValueError("不允许覆盖已提交材料")
        if self._now >= self.deadline:
            self._late[seat.team] = Seal(view.model_dump_json(), self._now)
            return
        self._board.seal(seat, view.model_dump_json())
        self._submissions[seat.team] = self._now
        if view.requestedBp is not None:
            self._proposed[seat.team] = view.requestedBp

    def check_proposals(self) -> None:
        """Use only the precommitted single-name limit and proposed basis points.

        This is a binary pre-check of a whole proposal. It never clips or
        implements the director's separate allocation. Hide it until reveal.
        """
        if self._now >= self.deadline:
            raise ValueError("不能在拆开后补办事前检查")
        for team, value in self._proposed.items():
            if team not in self._checked:
                self._checked[team] = RuleReceipt(
                    at=_time(self._now), limitBp=self._limit, excessBp=max(0, value - self._limit)
                )

    def director(self, message: str) -> None:
        self._board.publish()
        if self._proposed.keys() != self._checked.keys():
            raise ValueError("缺少事前检查，不能登记总监判断")
        if self._memos or not message.strip():
            raise ValueError("只保存一份总监判断")
        self._memos.append(CouncilMemo(at=_time(self._now), kind="director", message=message))

    def discuss(self, message: str) -> None:
        if not self._memos or not message.strip():
            raise ValueError("须先完成本轮，讨论只供后续复核")
        self._memos.append(CouncilMemo(at=_time(self._now), kind="discussion", message=message))

    def snapshot(self) -> TeamRound:
        opened = self._now >= self.deadline
        visible = self._board.publish() if opened else {}
        rows: list[TeamPosition] = []
        teams: tuple[Team, ...] = ("A", "B", "C", "D")
        for team in teams:
            seat = self._seats.get(team)
            submitted = self._submissions.get(team)
            record = visible.get(team)
            late = self._late.get(team)
            rows.append(
                TeamPosition(
                    team=team,
                    status=(
                        "absent"
                        if not seat
                        else ("published" if record else "missed")
                        if opened
                        else ("sealed" if submitted else "writing")
                    ),
                    submitted=_time(submitted) if submitted else None,
                    late=_time(late.at) if late else None,
                    view=TeamViewpoint.model_validate_json(record.decision) if record else None,
                    rule=self._checked.get(team) if record else None,
                    manager=seat.term if seat and opened else None,
                    channel=seat.provider if seat and opened else None,
                )
            )
        return TeamRound(
            topic=self._topic,
            frozen=_time(self._frozen),
            deadline=_time(self.deadline),
            positions=rows,
            memos=self._memos.copy(),
        )
