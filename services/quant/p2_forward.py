"""Walk-forward exercise over two predeclared variants. This is not a matching engine."""

from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta
from fractions import Fraction
from math import ceil
from typing import Literal, TypeGuard

from services.market.instruments import is_session, local, next_session
from services.market.sample_selection import ScoreRevision, select_as_of
from services.quant.p2_forward_cases import (
    FOLDS,
    PLANS,
    PRIOR,
    REGISTERED,
    SIGN_FAMILY_ALPHA_BP,
    TRAINING,
    Calibration,
    Fold,
    Interval,
    Mark,
    Opening,
    Plan,
    at,
    decision_fingerprint,
    fingerprint,
    registration,
)
from services.research.pilot_cloud import replay_cloud


@dataclass(frozen=True, slots=True)
class Decision:
    cutoff: datetime
    trained_on: tuple[date, ...]
    threshold_bp: int | None
    symbol: str | None
    revision: int | None
    score_bp: int | None
    digest: str
    interval: Interval | None
    reason: str


@dataclass(frozen=True, slots=True)
class Estimate:
    """Keep fractional basis points through aggregation and the decision boundary."""

    gross: Fraction
    cost: int
    benchmark: Fraction

    @property
    def net(self) -> Fraction:
        return self.gross - self.cost

    @property
    def excess(self) -> Fraction:
        return self.net - self.benchmark


@dataclass(frozen=True, slots=True)
class Outcome:
    decision: Decision
    reason: str
    measurement: Estimate | None = None
    opening: Opening | None = None
    mark: Mark | None = None


@dataclass(frozen=True, slots=True)
class Evaluation:
    plan: Plan
    attempts: tuple[Outcome, ...]
    aggregate: Estimate | None
    verdict: Literal["failed", "insufficient", "passed"]

    @property
    def admitted(self) -> tuple[Outcome, ...]:
        return tuple(item for item in self.attempts if item.measurement is not None)

    @property
    def digest(self) -> str:
        return fingerprint(asdict(self))


def _positive(value: object) -> TypeGuard[int]:
    return type(value) is int and value > 0


def _integer(value: Fraction) -> int:
    if value.denominator != 1:
        raise ValueError("本算例只接受可无损表示的整数基点")
    return value.numerator


def _bp(first: int, last: int) -> Fraction:
    return Fraction((last - first) * 10_000, first)


def decide(
    plan: Plan, day: date, scores: tuple[ScoreRevision, ...], training: tuple[Calibration, ...]
) -> Decision:
    """Only time-qualified signal inputs are available here. No open or exit labels."""
    cutoff = at(day, 15, 20)
    first = next_session(day)
    last = next_session(first)
    if not is_session(day) or not plan.frozen < cutoff < at(last, 15, 20) <= plan.valid_until:
        raise ValueError("决策或观察区间超出登记有效期")
    history: dict[date, Calibration] = {}
    for label in training:
        if local(label.available) > cutoff or next_session(label.day) >= day:
            continue
        maturity = at(next_session(label.day), 15)
        if (
            not is_session(label.day)
            or maturity > label.available
            or not _positive(label.opening_fen)
            or not _positive(label.closing_fen)
            or history.setdefault(label.day, label) != label
        ):
            raise ValueError("训练标签时点、价格或同日版本有误")
    mature = tuple(history[d] for d in sorted(history)[-plan.train_count :])
    visible = select_as_of(scores, as_of=cutoff, limit=1)
    if any(local(row.published_at) < at(day, 15) for row in (*visible.ranking, *visible.removed)):
        raise ValueError("不能把其他来源日的分数补入本轮")
    digest = decision_fingerprint(plan, visible, mature)
    dates = tuple(row.day for row in mature)
    if len(dates) < plan.train_count:
        return Decision(cutoff, dates, None, None, None, None, digest, None, "training_gap")
    total = sum((_bp(c.opening_fen, c.closing_fen) for c in mature), Fraction())
    threshold = ceil(total / len(mature)) + plan.margin_bp
    if visible.removed or {r.identity for r in visible.ranking} != set(plan.symbols):
        return Decision(cutoff, dates, threshold, None, None, None, digest, None, "pool_gap")
    leader = visible.selected[0]
    if leader.score is None:
        raise ValueError("未得到稳定的首选因子分数")
    interval = Interval(leader.identity, first, last)
    return Decision(
        cutoff,
        dates,
        threshold,
        leader.identity,
        leader.revision,
        leader.score,
        digest,
        interval,
        "eligible" if leader.score >= threshold else "below_threshold",
    )


def _observe(plan: Plan, decision: Decision, fold: Fold) -> Outcome:
    period = decision.interval
    if not period:
        raise ValueError("缺少预登记的观察区间")
    start = at(period.first, 9, 30)
    quote = fold.opening
    if not quote:
        return Outcome(decision, "missing_open")

    def skipped(reason: str) -> Outcome:
        return Outcome(decision, reason, opening=quote)

    if quote.symbol != period.symbol or quote.basis != "raw" or quote.official is not True:
        return skipped("unverified_open")
    if any(
        not isinstance(t, datetime) or t.utcoffset() is None
        for t in (quote.event, quote.received, quote.available)
    ):
        return skipped("opening_time")
    if not (
        decision.cutoff
        < start
        < local(quote.event)
        <= local(quote.received)
        <= local(quote.available)
        <= start + timedelta(seconds=5)
        and quote.available - quote.event <= timedelta(seconds=3)
    ):
        return skipped("opening_time")
    if quote.status != "normal":
        return skipped("suspended" if quote.status == "suspended" else "status_unknown")
    if not _positive(quote.sellers):
        return skipped("seller_missing")
    if (
        quote.sellers < plan.observation_size
        or not _positive(quote.matched)
        or quote.matched * plan.capacity_pct < 100 * plan.observation_size
    ):
        return skipped("capacity")
    if not _positive(quote.price_fen) or not _positive(quote.index_fen):
        return skipped("open_price")
    mark = fold.mark
    if (
        mark is None
        or mark.symbol != period.symbol
        or mark.official is not True
        or mark.basis != quote.basis
        or any(
            not isinstance(t, datetime) or t.utcoffset() is None
            for t in (mark.event, mark.available)
        )
        or local(mark.event) != at(period.last, 15)
        or not mark.event <= local(mark.available) <= at(period.last, 15, 20)
        or not _positive(mark.price_fen)
        or not _positive(mark.index_fen)
    ):
        return Outcome(decision, "mark_unverified", opening=quote, mark=mark)
    measurement = Estimate(
        _bp(quote.price_fen, mark.price_fen),
        sum(plan.costs_bp),
        _bp(quote.index_fen, mark.index_fen),
    )
    return Outcome(decision, "observed", measurement, quote, mark)


def evaluate(plan: Plan, folds: tuple[Fold, ...], training: tuple[Calibration, ...]) -> Evaluation:
    """Select, reserve intervals, then reveal opening and mark evidence in that order."""
    if registration(plan, tuple(f.day for f in folds)) not in REGISTERED:
        raise ValueError("版本或决策日清单与预登记不符")
    attempts: list[Outcome] = []
    claimed: list[Interval] = []
    for fold in folds:
        d = decide(plan, fold.day, fold.scores, training)
        span = d.interval
        if d.reason != "eligible" or span is None:
            attempts.append(Outcome(d, d.reason))
        elif any(span.intersects(previous) for previous in PRIOR):
            attempts.append(Outcome(d, "seen"))
        elif any(span.intersects(previous) for previous in claimed):
            attempts.append(Outcome(d, "overlap"))
        else:
            # Exclusion is independent of the as-yet unseen success or loss.
            claimed.append(span)
            attempts.append(_observe(plan, d, fold))
    values = [a.measurement for a in attempts if a.measurement is not None]
    n = len(values)
    aggregate = (
        Estimate(
            sum((v.gross for v in values), Fraction()) / n,
            sum(plan.costs_bp),
            sum((v.benchmark for v in values), Fraction()) / n,
        )
        if values
        else None
    )
    if not aggregate or n < plan.minimum:
        return Evaluation(plan, tuple(attempts), aggregate, "insufficient")
    return Evaluation(
        plan, tuple(attempts), aggregate, "passed" if aggregate.excess > 0 else "failed"
    )


def sensitivity(evaluation: Evaluation) -> tuple[Estimate, ...]:
    """Read-only counterfactuals. This never edits the cost used to judge a method."""
    base = evaluation.aggregate
    if not base:
        return ()
    return tuple(Estimate(base.gross, bp, base.benchmark) for bp in evaluation.plan.sensitivity_bp)


def independent_windows(evaluations: tuple[Evaluation, ...]) -> tuple[Interval, ...]:
    """Count a shared interval once across versions; no fractional extra observations."""
    accepted: list[Interval] = []
    spans = {
        span
        for evaluation in evaluations
        for item in evaluation.admitted
        if (span := item.decision.interval) is not None
    }
    for span in sorted(spans, key=lambda s: (s.first, s.last, s.symbol)):
        if not any(span.intersects(s) for s in (*PRIOR, *accepted)):
            accepted.append(span)
    return tuple(accepted)


def report() -> tuple[Evaluation, ...]:
    return tuple(evaluate(plan, FOLDS, TRAINING) for plan in PLANS)


@dataclass(frozen=True, slots=True)
class SignResolution:
    version: int
    comparisons: int
    per_test_level: Fraction
    non_ties: int
    best_case_tail: Fraction

    @property
    def too_few(self) -> bool:
        return self.best_case_tail > self.per_test_level


def sign_resolution() -> tuple[SignResolution, ...]:
    """Can even all wins reach the planned sign-test level? No inference or ranking."""
    comparisons = len(REGISTERED)
    level = Fraction(SIGN_FAMILY_ALPHA_BP, 10_000 * comparisons)
    result = []
    for version in report():
        count = sum(
            row.measurement.excess != 0 for row in version.attempts if row.measurement is not None
        )
        # Under independent fair signs, exactly one sign vector is all-positive.
        # This theoretical bound is not an observed p-value for these windows.
        result.append(
            SignResolution(version.plan.version, comparisons, level, count, Fraction(1, 2**count))
        )
    return tuple(result)


def exercise() -> dict[str, int | bool]:
    """Closed summary. Channel denial does not change either frozen comparison."""
    from services.quant.p2_forward_audit import verify

    versions = report()
    base, variant = versions
    if not base.aggregate or not variant.aggregate:
        raise ValueError("固定复核缺少有效的开盘与收盘对照")
    original = base.digest
    trials = sensitivity(base)
    # Withhold the correction made available one microsecond after the cutoff.
    event = FOLDS[1]
    earlier = decide(base.plan, event.day, event.scores[:-1], TRAINING)
    cloud = replay_cloud("openai", "no_key")
    return dict(
        versions=len(versions),
        folds=len(base.attempts),
        validA=len(base.admitted),
        validB=len(variant.admitted),
        uniqueWindows=len(independent_windows(versions)),
        grossBp=_integer(base.aggregate.gross),
        costBp=base.aggregate.cost,
        netBp=_integer(base.aggregate.net),
        benchmarkBp=_integer(base.aggregate.benchmark),
        excessBp=_integer(base.aggregate.excess),
        candidateExcessBp=_integer(variant.aggregate.excess),
        failedA=base.verdict == "failed",
        insufficientB=variant.verdict == "insufficient",
        overlapBlocked=any(x.reason == "overlap" for x in base.attempts),
        seenBlocked=any(x.reason == "seen" for x in base.attempts),
        futureStable=earlier == base.attempts[1].decision,
        trialStable=original == base.digest and trials[0].excess > 0 and base.aggregate.excess < 0,
        independentlyVerified=all(verify(v, FOLDS, TRAINING) for v in versions),
        cloudBlocked=cloud["status"] == "paused"
        and cloud["requests"] == cloud["toolCalls"] == 0
        and cloud["localFallback"] is False,
        externalRequests=cloud["externalRequests"],
        spentFen=cloud["spentFen"],
        orderCount=0,
    )
