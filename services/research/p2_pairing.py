"""AI12/AI13. Paired scoring over a sealed synthetic announcement exercise.

A and B below denote channels, not investment teams. No client, private research,
account, fee store, order, application entry point or filesystem is needed.
"""

from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from threading import Lock
from typing import Literal

from services.quant.pilot_holdout import AlreadySeen
from services.quant.pilot_study import CUTOFF
from services.research.p2_roles import role_checks
from services.research.pilot_protocol import MODELS

type Channel = Literal["openai", "deepseek"]
type Role = Literal["lead", "reviewer"]
type Cause = Literal["summary", "budget", "material"]

# Twenty frozen announcements. The independent checker uses income minus expense
# in integer fen. Neither model receives another role's answer or a scoring hint.
_FACTS = (
    (120, 20),
    (180, 24),
    (495, 380),
    (740, 810),
    (650, 650),
    (710, 510),
    (940, 1050),
    (75, 25),
    (340, 300),
    (1010, 905),
    (1350, 480),
    (240, 249),
    (104, 24),
    (730, 350),
    (900, 960),
    (815, 712),
    (684, 321),
    (620, 120),
    (450, 449),
    (1230, 1000),
)
# Fixed replies, independent of the above checker. No response for A's last item.
_A = (100, 165, 115, -70, 0, 200, -110, 50, 40, 105, 870, -9, 80, 380, -60, 103, 363, 500, 1, None)
_B = (100, 156, 115, -70, 0, 200, 110, 50, 40, 105, 870, -9, 80, 390, -60, 103, 363, 500, 1, 230)
_CHANNELS: tuple[Channel, Channel] = ("openai", "deepseek")
_PINNED = {p: MODELS[p] for p in _CHANNELS}
_FEES = {"openai": 2, "deepseek": 3}
_WINDOW = timedelta(minutes=1)


def opening(number: int) -> datetime:
    if type(number) is not int or not 1 <= number <= len(_FACTS):
        raise ValueError("题号未登记")
    return CUTOFF + (number - 1) * _WINDOW


def announcement(number: int) -> tuple[int, int]:
    """The two values available at assignment in the already published rehearsal."""
    opening(number)
    return _FACTS[number - 1]


@dataclass(frozen=True, slots=True)
class Reply:
    number: int
    channel: Channel
    model: str
    role: Role
    received: datetime
    net_fen: int
    simulated_fee_fen: int

    def __post_init__(self) -> None:
        if (
            self.channel not in _CHANNELS
            or self.model != _PINNED[self.channel]
            or self.role not in ("lead", "reviewer")
            or self.received.tzinfo is None
            or self.received < opening(self.number)
            or type(self.net_fen) is not int
            or type(self.simulated_fee_fen) is not int
            or self.simulated_fee_fen != _FEES[self.channel]
        ):
            raise ValueError("回执与登记的通道、角色、时间、金额或合成费率不符")

    @property
    def correct(self) -> bool:
        income, expense = _FACTS[self.number - 1]
        return self.net_fen == income - expense


@dataclass(frozen=True, slots=True)
class Exposure:
    recipient: Channel
    cause: Cause
    start: datetime
    end: datetime

    def __post_init__(self) -> None:
        if (
            self.recipient not in _CHANNELS
            or self.cause not in ("summary", "budget", "material")
            or self.start.tzinfo is None
            or self.end.tzinfo is None
            or self.start >= self.end
        ):
            raise ValueError("干预来源或时间区间无效")

    def affects(self, reply: Reply) -> bool:
        # [start, end) overlaps the time from assignment through sealing.
        # Without a finer sequence, an exposure at the sealing instant counts.
        return (
            self.recipient == reply.channel
            and self.start <= reply.received
            and self.end > opening(reply.number)
        )


def fixture() -> tuple[Reply, ...]:
    rows = []
    for channel, answers, seconds in zip(_CHANNELS, (_A, _B), (20, 35), strict=True):
        if len(answers) != len(_FACTS):
            raise ValueError("必须保留全部分配题，包括缺交")
        for i, answer in enumerate(answers, 1):
            if answer is None:
                continue
            lag = {("openai", 19): 61, ("deepseek", 18): 60}.get((channel, i), seconds)
            rows.append(
                Reply(
                    i,
                    channel,
                    _PINNED[channel],
                    "lead",
                    opening(i) + timedelta(seconds=lag),
                    answer,
                    _FEES[channel],
                )
            )
    return tuple(rows)


def interventions() -> tuple[Exposure, ...]:
    # Alternate visibility rules applied to the same archive, not new model trials.
    def during(number: int, channel: Channel, cause: Cause) -> Exposure:
        start = opening(number)
        return Exposure(channel, cause, start + timedelta(seconds=5), start + _WINDOW)

    return (
        during(2, "openai", "summary"),
        during(7, "deepseek", "budget"),
        during(14, "deepseek", "material"),
    )


def _unique(replies: tuple[Reply, ...]) -> tuple[Reply, ...]:
    attempts: dict[tuple[int, str, Role], Reply] = {}
    for row in replies:
        key = row.number, row.model, row.role
        if attempts.setdefault(key, row) != row:
            raise ValueError("同一题、模型与角色收到冲突回执")
    return tuple(attempts[k] for k in sorted(attempts))


class Holdout:
    """One immutable announcement set for a single rehearsal, claimed before disclosure."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._claim: tuple[int, tuple[Reply, ...]] | None = None

    def disclose(self, operation: int, replies: tuple[Reply, ...]) -> tuple[Reply, ...]:
        if type(operation) is not int or operation < 1:
            raise ValueError("申请号无效")
        unique = _unique(replies)
        with self._lock:
            if self._claim is None:
                self._claim = operation, unique
            elif self._claim[0] != operation:
                raise AlreadySeen("角色、干预和方法变更均不能重置这组留出")
            elif self._claim[1] != unique:
                raise ValueError("重试不得修改已披露的答卷")
            return self._claim[1]


def _rate(numerator: int, denominator: int) -> int | None:
    if not denominator:
        return None
    whole, remainder = divmod(numerator * 10_000, denominator)
    return whole + int(2 * remainder >= denominator)


@dataclass(frozen=True, slots=True)
class Paired:
    ontime_a: int
    ontime_b: int
    common: frozenset[int]
    excluded: frozenset[int]
    correct_a: int
    correct_b: int
    errors: int
    simulated_fee_fen: int

    @property
    def rates(self) -> tuple[int | None, int | None]:
        return _rate(self.correct_a, len(self.common)), _rate(self.correct_b, len(self.common))


def score(replies: tuple[Reply, ...], exposures: tuple[Exposure, ...] = ()) -> Paired:
    unique = _unique(replies)
    eligible: dict[Channel, dict[int, Reply]] = {p: {} for p in _CHANNELS}
    for row in unique:
        # Only the predesignated lead counts. Never substitute a timely or
        # more accurate reviewer's answer for a late or missing manager.
        if row.role == "lead" and row.received < opening(row.number) + _WINDOW:
            eligible[row.channel][row.number] = row
    left, right = (eligible[p] for p in _CHANNELS)
    both = frozenset(left.keys() & right.keys())
    excluded = frozenset(
        n for n in both if any(e.affects(left[n]) or e.affects(right[n]) for e in exposures)
    )
    common = both - excluded
    return Paired(
        len(left),
        len(right),
        common,
        excluded,
        sum(left[n].correct for n in common),
        sum(right[n].correct for n in common),
        sum(not r.correct for r in unique),
        sum(r.simulated_fee_fen for r in unique),
    )


def exercise() -> dict[str, int | bool]:
    """No inputs. Every derivative view reads the same fictional twenty assignments."""
    holdout = Holdout()
    rows = holdout.disclose(1, fixture())
    base = score(rows)
    strict = score(rows, interventions())
    disjoint = score(tuple(r for r in rows if (r.channel == "openai") == (r.number <= 10)))
    reviewer = replace(
        next(r for r in rows if r.number == 2 and r.channel == "openai"),
        role="reviewer",
        net_fen=156,
    )
    alternate = (*rows, reviewer)
    shared = score(alternate)
    expected_shared = replace(
        base, simulated_fee_fen=base.simulated_fee_fen + reviewer.simulated_fee_fen
    )
    try:
        holdout.disclose(2, alternate)
    except AlreadySeen:
        blocked = holdout.disclose(1, rows) is rows
    else:
        raise RuntimeError("同组样本重复披露")
    assigned = len(_FACTS)
    a, b = base.rates
    availability_a = _rate(base.ontime_a, assigned)
    availability_b = _rate(base.ontime_b, assigned)
    if a is None or b is None or availability_a is None or availability_b is None:
        raise ValueError("合成对照缺少共同可比样本")
    return dict(
        assigned=assigned,
        ontimeA=base.ontime_a,
        ontimeB=base.ontime_b,
        ontimeABp=availability_a,
        ontimeBBp=availability_b,
        common=len(base.common),
        correctA=base.correct_a,
        correctB=base.correct_b,
        rateABp=a,
        rateBBp=b,
        zeroInsufficient=not disjoint.common and disjoint.rates == (None, None),
        sharedDedup=shared == expected_shared,
        interventionExcluded=(
            strict.excluded == {2, 7, 14}
            and strict.errors == base.errors
            and strict.simulated_fee_fen == base.simulated_fee_fen
        ),
        exposed=len(strict.excluded),
        strictCommon=len(strict.common),
        errorsRetained=strict.errors,
        simulatedFeeFen=strict.simulated_fee_fen,
        holdoutBlocked=blocked,
        externalRequests=0,
        spentFen=0,
        **role_checks(),
    )
