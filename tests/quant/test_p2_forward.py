"""Causality, negative evidence, cost trials and independent checks of B's rolling exercise."""

from collections import Counter
from dataclasses import FrozenInstanceError, replace
from datetime import date, timedelta
from fractions import Fraction

import pytest

from services.quant import p2_forward
from services.quant.p2_forward import (
    decide,
    evaluate,
    exercise,
    independent_windows,
    report,
    sensitivity,
    sign_resolution,
)
from services.quant.p2_forward_audit import review, verify
from services.quant.p2_forward_cases import (
    FOLDS,
    PLANS,
    PRIOR,
    REGISTERED,
    TRAINING,
    Calibration,
    at,
    registration,
)

FIRST = FOLDS[1]
Q = FIRST.opening
M = FIRST.mark


def _changed(fold, index=1):
    return (*FOLDS[:index], fold, *FOLDS[index + 1 :])


def test_no_cloud_payload_permissions_account_or_cross_process_effects(monkeypatch):
    def forbidden(*args, **kwargs):
        pytest.fail("this comparison cannot access model, account, data files or storage")

    for path in (
        "builtins.open",
        "os.open",
        "socket.getaddrinfo",
        "socket.socket.connect",
        "subprocess.Popen",
        "sqlite3.connect",
        "services.research.model_probe.probe_local",
        "services.research.pilot_cloud.request",
        "services.research.pilot_cloud.fixture",
    ):
        monkeypatch.setattr(path, forbidden)
    expected = {
        "versions": 2,
        "folds": 15,
        "validA": 4,
        "validB": 2,
        "uniqueWindows": 4,
        "grossBp": 90,
        "costBp": 25,
        "netBp": 65,
        "benchmarkBp": 75,
        "excessBp": -10,
        "candidateExcessBp": 10,
        "failedA": True,
        "insufficientB": True,
        "overlapBlocked": True,
        "seenBlocked": True,
        "futureStable": True,
        "trialStable": True,
        "independentlyVerified": True,
        "cloudBlocked": True,
        "externalRequests": 0,
        "spentFen": 0,
        "orderCount": 0,
    }
    result = exercise()
    assert result == expected == exercise()
    assert all(type(v) is type(expected[k]) for k, v in result.items())
    with pytest.raises(TypeError):
        exercise(source="unapproved")


def test_frozen_family_retains_each_failed_attempt_and_equal_weight_loss():
    base, candidate = report()
    assert base.plan.parent is None and candidate.plan.parent == base.plan.version
    assert base.plan.frozen < candidate.plan.frozen < TRAINING[0].available
    assert base.plan.family == candidate.plan.family
    assert candidate.plan.margin_bp - base.plan.margin_bp == 5
    assert tuple(registration(p, tuple(f.day for f in FOLDS)) for p in PLANS) == REGISTERED
    assert [x.measurement.gross for x in base.admitted] == [200, -100, 120, 140]
    assert [x.measurement.benchmark for x in base.admitted] == [150, -50, 100, 100]
    assert [x.measurement.excess for x in base.admitted] == [25, -75, -5, 15]
    assert base.verdict == "failed" and base.aggregate.excess == -10
    assert candidate.verdict == "insufficient" and candidate.aggregate.excess == 10
    assert candidate.aggregate.net == 135 and candidate.aggregate.benchmark == 125
    assert len(base.attempts) == len(candidate.attempts) == len(FOLDS) == 15
    assert [r.reason for r in base.attempts] == [
        "seen",
        "observed",
        "overlap",
        "observed",
        "observed",
        "observed",
        "suspended",
        "status_unknown",
        "missing_open",
        "opening_time",
        "opening_time",
        "capacity",
        "seller_missing",
        "mark_unverified",
        "below_threshold",
    ]
    for item in base.attempts:
        assert (item.measurement is not None) == (item.reason == "observed")
        assert len(item.decision.digest) == 64
    assert Counter(c.status for c in review(base, FOLDS, TRAINING)) == {
        "verified": 4,
        "excluded": 3,
        "insufficient": 8,
    }
    assert Counter(c.status for c in review(candidate, FOLDS, TRAINING)) == {
        "verified": 2,
        "excluded": 5,
        "insufficient": 8,
    }


def test_preregistration_rejects_cost_threshold_lineage_and_calendar_drift():
    plan = PLANS[0]
    for variation in (
        dict(minimum=1),
        dict(version=True),
        dict(costs_bp=(1,)),
        dict(margin_bp=1),
        dict(benchmark="changed"),
        dict(parent=99),
        dict(symbols=plan.symbols[::-1]),
        dict(frozen=plan.frozen + timedelta(days=1)),
        dict(capacity_pct=50),
    ):
        with pytest.raises(ValueError, match="预登记"):
            evaluate(replace(plan, **variation), FOLDS, TRAINING)
    for dates in (FOLDS[:-1], FOLDS[::-1], (FIRST, *FOLDS[1:])):
        with pytest.raises(ValueError, match="预登记"):
            evaluate(plan, dates, TRAINING)


def test_rolling_calibration_uses_only_previously_mature_labels_and_is_order_invariant():
    base = report()[0]
    assert [r.decision.threshold_bp for r in base.attempts[:8]] == [50, 50, 50, 55, 60, 62, 62, 55]
    assert [t.day for t in TRAINING[:3]] == list(base.attempts[2].decision.trained_on)
    assert [t.day for t in TRAINING[1:4]] == list(base.attempts[3].decision.trained_on)
    concurrent = Calibration(date(2026, 3, 5), 10_000, 11_000, at(FIRST.day, 15, 0, 1))
    original = base.attempts[1].decision
    # The new training close occurs on the evaluation day. This rule still purges it.
    assert decide(PLANS[0], FIRST.day, FIRST.scores, (*TRAINING, concurrent)) == original
    earlier = replace(concurrent, day=date(2026, 3, 4), available=at(date(2026, 3, 5), 15, 0, 5))
    assert (
        decide(PLANS[0], FIRST.day, FIRST.scores, (*TRAINING, earlier)).reason == "below_threshold"
    )
    assert decide(PLANS[0], FIRST.day, FIRST.scores, TRAINING[:2]).reason == "training_gap"
    assert evaluate(PLANS[0], FOLDS, (*TRAINING[::-1], TRAINING[0])) == base
    with pytest.raises(ValueError, match="训练标签"):
        evaluate(PLANS[0], FOLDS, (*TRAINING, replace(TRAINING[0], closing_fen=9900)))


def test_revised_score_one_microsecond_late_cannot_displace_the_original_winner():
    plan = PLANS[0]
    original = decide(plan, FIRST.day, FIRST.scores[:-1], TRAINING)
    assert original == decide(plan, FIRST.day, FIRST.scores[::-1], TRAINING)
    assert original.symbol == "FWD01" and original.revision == 1
    assert original.interval.first == date(2026, 3, 9)
    assert FIRST.scores[-1].available_at == original.cutoff + timedelta(microseconds=1)
    revised = replace(FIRST.scores[-1], available_at=original.cutoff)
    scores = (*FIRST.scores[:-1], revised)
    visible = decide(plan, FIRST.day, scores, TRAINING)
    assert visible.symbol == "FWD03" and visible.revision == 2
    assert original.digest != visible.digest
    # A changed selection may not borrow FWD01's opening evidence.
    tapes = _changed(replace(FIRST, scores=scores))
    result = evaluate(plan, tapes, TRAINING)
    assert result.attempts[1].reason == "unverified_open"
    assert verify(result, tapes, TRAINING)
    equal = FOLDS[5]
    tied = decide(plan, equal.day, equal.scores[::-1], TRAINING)
    assert tied.symbol == "FWD01" and tied.score_bp == tied.threshold_bp == 62
    assert tied.interval.first == date(2026, 4, 7)  # weekend plus calendar closure


def test_missing_member_or_unsupported_time_cannot_qualify_a_partial_pool():
    partial = replace(FIRST, scores=FIRST.scores[1:])
    tapes = _changed(partial)
    result = evaluate(PLANS[0], tapes, TRAINING)
    assert result.attempts[1].reason == "pool_gap" and result.attempts[1].opening is None
    assert verify(result, tapes, TRAINING)
    previous = replace(FIRST.scores[0], published_at=at(FIRST.day, 14, 59, 59))
    with pytest.raises(ValueError, match="来源日"):
        decide(PLANS[0], FIRST.day, (previous, *FIRST.scores[1:]), TRAINING)


def test_already_seen_and_touching_intervals_cannot_raise_observation_count():
    base, variant = report()
    assert base.attempts[0].decision.interval == PRIOR[0]
    assert base.attempts[1].decision.interval.last == base.attempts[2].decision.interval.first
    assert not base.attempts[0].opening and not base.attempts[2].opening
    assert independent_windows((variant, base, variant, base)) == independent_windows((base,))
    assert len(independent_windows((variant, base))) == 4
    # Losing a quote cannot trigger ex post substitution of an overlapping observation.
    tapes = _changed(replace(FIRST, opening=None))
    revised = evaluate(PLANS[0], tapes, TRAINING)
    assert revised.attempts[1].reason == "missing_open" and revised.attempts[2].reason == "overlap"
    assert revised.aggregate.gross == Fraction(160, 3)
    assert revised.verdict == "insufficient" and verify(revised, tapes, TRAINING)


@pytest.mark.parametrize(
    "change,reason",
    [
        (dict(symbol="FWD03"), "unverified_open"),
        (dict(basis="adjusted"), "unverified_open"),
        (dict(official=1), "unverified_open"),
        (dict(event=Q.event - timedelta(seconds=1)), "opening_time"),
        (dict(received=Q.available + timedelta(seconds=1)), "opening_time"),
        (dict(event=Q.event.replace(tzinfo=None)), "opening_time"),
        (dict(available=Q.event + timedelta(seconds=3, microseconds=1)), "opening_time"),
        (dict(available=Q.available + timedelta(days=1)), "opening_time"),
        (dict(status="suspended"), "suspended"),
        (dict(status="unknown"), "status_unknown"),
        (dict(matched=999), "capacity"),
        (dict(sellers=99), "capacity"),
        (dict(sellers=None), "seller_missing"),
        (dict(matched=None), "capacity"),
        (dict(price_fen=True), "open_price"),
        (dict(index_fen=0), "open_price"),
    ],
)
def test_bad_open_event_never_uses_a_close_as_a_replacement(change, reason):
    tape = _changed(replace(FIRST, opening=replace(Q, **change)))
    trial = evaluate(PLANS[0], tape, TRAINING)
    row = trial.attempts[1]
    assert row.reason == reason and row.measurement is row.mark is None
    assert len(trial.admitted) == 3 and trial.verdict == "insufficient"
    assert verify(trial, tape, TRAINING)


@pytest.mark.parametrize(
    "mark",
    [
        None,
        replace(M, price_fen=-1),
        replace(M, index_fen=False),
        replace(M, event=M.event - timedelta(days=1)),
        replace(M, official=False),
        replace(M, available=M.event + timedelta(minutes=20, microseconds=1)),
        replace(M, basis="adjusted"),
        replace(M, symbol="FWD02"),
    ],
)
def test_missing_or_revised_terminal_evidence_is_retained_as_uncertain(mark):
    tape = _changed(replace(FIRST, mark=mark))
    trial = evaluate(PLANS[0], tape, TRAINING)
    assert trial.attempts[1].reason == "mark_unverified"
    assert trial.attempts[1].decision == report()[0].attempts[1].decision
    assert verify(trial, tape, TRAINING)


def test_zero_observations_never_imply_zero_performance_or_a_verified_result():
    tape = tuple(replace(f, opening=None) for f in FOLDS)
    result = evaluate(PLANS[0], tape, TRAINING)
    assert result.verdict == "insufficient" and result.aggregate is None
    assert not result.admitted and not sensitivity(result)
    assert not verify(result, tape, TRAINING)


def test_cost_trials_and_non_integral_changes_never_mutate_a_sealed_result():
    base, variant = report()
    before = base.digest
    assert [row.excess for row in sensitivity(base)] == [15, 1, 0, -10, -35]
    assert [row.excess for row in sensitivity(variant)] == [35, 21, 20, 10, -15]
    with pytest.raises(FrozenInstanceError):
        base.plan.margin_bp = 25
    tape = _changed(replace(FIRST, opening=replace(Q, price_fen=2501)))
    trial = evaluate(PLANS[0], tape, TRAINING)
    assert trial.admitted[0].measurement.gross == Fraction(49 * 10_000, 2501)
    assert verify(trial, tape, TRAINING)
    assert trial.digest != before and base.digest == report()[0].digest == before


def test_audit_recomputes_every_row_and_exposes_offsetting_edits(monkeypatch):
    base = report()[0]

    def forbidden(*args):
        pytest.fail("D cannot call B's selector, price calculator or aggregate")

    for name in ("evaluate", "decide", "_observe", "_bp", "select_as_of"):
        monkeypatch.setattr(p2_forward, name, forbidden)
    assert verify(base, FOLDS, TRAINING)
    rows = list(base.attempts)
    for index, delta in ((1, 1), (3, -1)):
        original = rows[index].measurement
        rows[index] = replace(
            rows[index], measurement=replace(original, gross=original.gross + delta)
        )
    altered = replace(base, attempts=tuple(rows))
    assert altered.aggregate == base.aggregate
    assert not verify(altered, FOLDS, TRAINING)
    assert sum(c.status == "mismatch" for c in review(altered, FOLDS, TRAINING)) == 2
    assert not verify(replace(base, verdict="passed"), FOLDS, TRAINING)
    first = base.attempts[0]
    for damaged in (
        replace(first, decision=replace(first.decision, digest="changed")),
        replace(first, opening=FOLDS[0].opening),
        replace(first, reason="observed"),
    ):
        assert not verify(replace(base, attempts=(damaged, *base.attempts[1:])), FOLDS, TRAINING)


def test_opening_and_mark_cutoffs_are_inclusive_but_activation_is_strict():
    quote = replace(Q, event=at(Q.event.date(), 9, 30, 2), available=at(Q.event.date(), 9, 30, 5))
    mark = replace(M, available=at(M.event.date(), 15, 20))
    tape = _changed(replace(FIRST, opening=quote, mark=mark))
    result = evaluate(PLANS[0], tape, TRAINING)
    assert result.attempts[1].reason == "observed" and verify(result, tape, TRAINING)


def test_gross_return_tie_after_costs_is_still_a_failed_hypothesis():
    # A ten-fen increase adds 40 bp to one leg and 10 bp to the four-leg mean.
    # The following one-fen difference then crosses the strict boundary.
    for close, excess, verdict in ((2560, 0, "failed"), (2561, 1, "passed")):
        tape = _changed(replace(FIRST, mark=replace(M, price_fen=close)))
        result = evaluate(PLANS[0], tape, TRAINING)
        assert (result.aggregate.excess, result.verdict) == (excess, verdict)
        assert verify(result, tape, TRAINING)
    assert report()[0].verdict == "failed"


def test_review_rejects_evidence_substitutions_even_if_python_values_compare_equal():
    base, _ = report()
    row = base.attempts[1]
    for changed in (
        replace(row, decision=replace(row.decision, revision=True)),
        replace(row, decision=replace(row.decision, threshold_bp=50.0)),
        replace(row, decision=replace(row.decision, score_bp=56.0)),
        replace(row, opening=replace(row.opening, official=1)),
        replace(row, mark=replace(row.mark, price_fen=2550.0)),
        replace(row, measurement=replace(row.measurement, gross=200.0)),
    ):
        assert row == changed
        edited = replace(base, attempts=(base.attempts[0], changed, *base.attempts[2:]))
        assert not verify(edited, FOLDS, TRAINING)
    edited = replace(base, aggregate=replace(base.aggregate, cost=25.0))
    assert not verify(edited, FOLDS, TRAINING)


def test_multiple_comparisons_include_failed_and_insufficient_variants_and_ignore_ties(monkeypatch):
    before = report()
    base, candidate = sign_resolution()
    assert (base.version, candidate.version) == (1, 2)
    assert base.comparisons == candidate.comparisons == 2
    assert base.per_test_level == candidate.per_test_level == Fraction(1, 40)
    assert base.non_ties == 4 and base.best_case_tail == Fraction(1, 16)
    assert candidate.non_ties == 2 and candidate.best_case_tail == Fraction(1, 4)
    assert base.too_few and candidate.too_few and report() == before
    # First gross leg of 175 bp exactly covers the benchmark and costs.
    # Use a different entry to make an exact zero possible in whole fen.
    quote = replace(Q, price_fen=4_000)
    tape = _changed(replace(FIRST, opening=quote, mark=replace(M, price_fen=4_070)))
    revised = tuple(evaluate(plan, tape, TRAINING) for plan in PLANS)
    monkeypatch.setattr(p2_forward, "report", lambda: revised)
    assert [x.non_ties for x in sign_resolution()] == [3, 1]
    assert [x.best_case_tail for x in sign_resolution()] == [Fraction(1, 8), Fraction(1, 2)]
