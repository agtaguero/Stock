"""D reviews B's sealed rows. No calls to B's selector, return calculator or aggregator."""

from dataclasses import dataclass, fields
from datetime import date, datetime, timedelta
from fractions import Fraction
from math import lcm
from typing import Literal

from services.market.instruments import is_session, local, next_session
from services.market.sample_selection import ScoreRevision, Selection
from services.quant.p2_forward import Estimate, Evaluation, Outcome
from services.quant.p2_forward_cases import (
    PRIOR,
    REGISTERED,
    Calibration,
    Fold,
    Mark,
    Opening,
    Plan,
    at,
    decision_fingerprint,
    registration,
)


@dataclass(frozen=True, slots=True)
class Check:
    day: date
    status: Literal["verified", "excluded", "insufficient", "mismatch"]
    reason: str


def _same_event(source: Opening | Mark | None, record: Opening | Mark | None) -> bool:
    # Dataclass equality alone treats official=True and official=1 as identical.
    if source is None or record is None:
        return source is record
    return (
        type(source) is type(record)
        and source == record
        and all(
            type(getattr(source, field.name)) is type(getattr(record, field.name))
            for field in fields(source)
        )
    )


def _typed_estimate(value: Estimate) -> bool:
    return (
        type(value.gross) is Fraction
        and type(value.benchmark) is Fraction
        and type(value.cost) is int
    )


def _signal(
    plan: Plan,
    fold: Fold,
    training: tuple[Calibration, ...],
    row: Outcome,
) -> str:
    """Independently reconstruct the as-of ceiling, latest scores and tie break."""
    d = row.decision
    cutoff = at(fold.day, 15, 20)
    if d.cutoff != cutoff or not plan.frozen < cutoff < plan.valid_until:
        return "mismatch"
    completed: dict[date, Calibration] = {}
    for label in training:
        if label.available > cutoff or next_session(label.day) >= fold.day:
            continue
        if (
            not is_session(label.day)
            or at(next_session(label.day), 15) > label.available
            or type(label.opening_fen) is not int
            or type(label.closing_fen) is not int
            or min(label.opening_fen, label.closing_fen) <= 0
            or completed.setdefault(label.day, label) != label
        ):
            return "mismatch"
    recent = sorted(completed, reverse=True)[: plan.train_count]
    if tuple(reversed(recent)) != d.trained_on:
        return "mismatch"
    latest: dict[str, ScoreRevision] = {}
    for fact in sorted(fold.scores, key=lambda x: x.revision):
        if fact.available_at <= cutoff:
            if not (
                at(fold.day, 15)
                <= local(fact.published_at)
                <= fact.received_at
                <= fact.available_at
                and type(fact.revision) is int
                and fact.revision > 0
                and (fact.score is None or type(fact.score) is int)
            ):
                return "mismatch"
            previous = latest.get(fact.identity)
            if previous and previous.revision == fact.revision and previous != fact:
                return "mismatch"
            latest[fact.identity] = fact
    active = [v for v in latest.values() if v.score is not None]
    removed = [v for v in latest.values() if v.score is None]
    active.sort(key=lambda item: (-(item.score or 0), item.identity))
    removed.sort(key=lambda item: item.identity)
    pool = Selection(cutoff, 1, tuple(active), tuple(removed))
    mature = tuple(completed[day] for day in reversed(recent))
    if d.digest != decision_fingerprint(plan, pool, mature):
        return "mismatch"
    empty = (d.interval, d.symbol, d.score_bp, d.revision) == (None, None, None, None)
    if len(recent) < plan.train_count:
        return "training_gap" if d.threshold_bp is None and empty else "mismatch"

    # Give every calibration leg equal integer capital. Round by integer ceiling
    # only after all legs have contributed, including loss-making ones.
    stake = lcm(*(sample.opening_fen for sample in mature))
    profit = sum(stake // sample.opening_fen * sample.closing_fen - stake for sample in mature)
    denominator = stake * len(mature)
    threshold = (10_000 * profit + denominator - 1) // denominator + plan.margin_bp
    if type(d.threshold_bp) is not int or d.threshold_bp != threshold:
        return "mismatch"
    if set(latest) != set(plan.symbols) or any(v.score is None for v in latest.values()):
        return "pool_gap" if empty else "mismatch"
    best = max(v.score for v in latest.values() if v.score is not None)
    winner = min(name for name, r in latest.items() if r.score == best)
    entry = next_session(fold.day)
    if (
        type(d.revision) is not int
        or type(d.score_bp) is not int
        or (d.symbol, d.revision, d.score_bp) != (winner, latest[winner].revision, best)
        or not d.interval
        or (d.interval.symbol, d.interval.first, d.interval.last)
        != (winner, entry, next_session(entry))
    ):
        return "mismatch"
    return "below_threshold" if best < threshold else "eligible"


def _observed(plan: Plan, fold: Fold, row: Outcome) -> str:
    """D verifies actual marks using integer cross-products, including both benchmark legs."""
    q = fold.opening
    if not _same_event(q, row.opening):
        return "mismatch"
    if q is None:
        return "missing_open"
    if q.symbol != row.decision.symbol or q.basis != "raw" or q.official is not True:
        return "unverified_open"
    start = at(next_session(fold.day), 9, 30)
    if (
        any(
            not isinstance(t, datetime) or t.utcoffset() is None
            for t in (q.event, q.received, q.available)
        )
        or q.event <= start
        or q.available > start + timedelta(seconds=5)
        or q.available - q.event > timedelta(seconds=3)
        or not q.event <= q.received <= q.available
    ):
        return "opening_time"
    if q.status == "suspended":
        return "suspended"
    if q.status != "normal":
        return "status_unknown"
    if type(q.sellers) is not int or q.sellers <= 0:
        return "seller_missing"
    if (
        type(q.matched) is not int
        or min(q.sellers, q.matched * plan.capacity_pct // 100) < plan.observation_size
    ):
        return "capacity"
    if (
        type(q.price_fen) is not int
        or type(q.index_fen) is not int
        or min(q.price_fen, q.index_fen) <= 0
    ):
        return "open_price"
    m = fold.mark
    end = at(next_session(start.date()), 15)
    if not _same_event(m, row.mark):
        return "mismatch"
    if (
        not m
        or m.symbol != q.symbol
        or m.basis != "raw"
        or m.official is not True
        or any(not isinstance(t, datetime) or t.utcoffset() is None for t in (m.event, m.available))
        or m.event != end
        or not end <= m.available <= end + timedelta(minutes=20)
        or type(m.price_fen) is not int
        or type(m.index_fen) is not int
        or min(m.price_fen, m.index_fen) <= 0
    ):
        return "mark_unverified"
    result = row.measurement
    if (
        not result
        or not _typed_estimate(result)
        or result.cost != sum(plan.costs_bp)
        or (10_000 + result.gross) * q.price_fen != 10_000 * m.price_fen
        or (10_000 + result.benchmark) * q.index_fen != 10_000 * m.index_fen
    ):
        return "mismatch"
    return "observed"


def review(
    evaluation: Evaluation, folds: tuple[Fold, ...], training: tuple[Calibration, ...]
) -> tuple[Check, ...]:
    """Retain each non-observation. Never infer it was worth zero."""
    if registration(evaluation.plan, tuple(f.day for f in folds)) not in REGISTERED:
        raise ValueError("复核所需登记或日期不完整")
    prior = {(w.symbol, w.first, w.last) for w in PRIOR}
    reserved: set[tuple[str, date, date]] = set()
    checks = []
    for fold, row in zip(folds, evaluation.attempts, strict=True):
        reason = _signal(evaluation.plan, fold, training, row)
        if reason != row.decision.reason:
            reason = "mismatch"
        span = row.decision.interval
        if reason == "eligible" and span:
            if any(s == span.symbol and a <= span.last and span.first <= b for s, a, b in prior):
                reason = "seen"
            elif any(
                s == span.symbol and a <= span.last and span.first <= b for s, a, b in reserved
            ):
                reason = "overlap"
            else:
                reserved.add((span.symbol, span.first, span.last))
                reason = _observed(evaluation.plan, fold, row)
        if (
            reason == "mismatch"
            or reason != row.reason
            or (reason == "observed") != (row.measurement is not None)
            or (reason not in ("observed", "mark_unverified") and row.mark is not None)
            or (
                reason in ("training_gap", "pool_gap", "seen", "overlap", "below_threshold")
                and row.opening is not None
            )
        ):
            checks.append(Check(fold.day, "mismatch", row.reason))
        elif reason == "observed":
            checks.append(Check(fold.day, "verified", reason))
        elif reason in ("overlap", "seen", "below_threshold"):
            checks.append(Check(fold.day, "excluded", reason))
        else:
            checks.append(Check(fold.day, "insufficient", reason))
    return tuple(checks)


def verify(
    evaluation: Evaluation, folds: tuple[Fold, ...], training: tuple[Calibration, ...]
) -> bool:
    checks = review(evaluation, folds, training)
    if any(c.status == "mismatch" for c in checks):
        return False
    results = [row.measurement for row in evaluation.attempts if row.measurement]
    n = len(results)
    aggregate = evaluation.aggregate
    if not aggregate or not _typed_estimate(aggregate) or not n:
        return False
    net = sum(r.gross - sum(evaluation.plan.costs_bp) for r in results)
    index = sum(r.benchmark for r in results)
    outcome = (
        "insufficient" if n < evaluation.plan.minimum else "failed" if net <= index else "passed"
    )
    return (
        n == sum(c.status == "verified" for c in checks)
        and n * aggregate.net == net
        and n * aggregate.benchmark == index
        and aggregate.cost == sum(evaluation.plan.costs_bp)
        and evaluation.verdict == outcome
    )
