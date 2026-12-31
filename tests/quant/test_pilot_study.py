import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import timedelta
from threading import Barrier

import pytest

from packages.contracts.pilot_research import PilotStudy
from services.quant import pilot_holdout
from services.quant.pilot_holdout import AlreadySeen, historical_study, release
from services.quant.pilot_study import WINDOWS, Return, evaluate, replicate, snapshot


def test_out_of_sample_facts_and_bottom_up_cash_reproduction():
    total, legs = evaluate(WINDOWS)
    assert total == replicate(WINDOWS) == Return(560, 140, 500)
    assert total.net == 420 and total.excess == -80
    assert [item.gross for item in legs] == [900, 120, -320, 1110, 620, 930]
    assert [item.benchmark for item in legs] == [580, 440, -100, 780, 500, 800]
    # This intervention changes only the final out-of-sample price. Neither
    # implementation can pass by returning the archived 5.6% aggregate.
    changed = (*WINDOWS[:-1], replace(WINDOWS[-1], exit=2210))
    revised, revised_legs = evaluate(changed)
    assert revised == replicate(changed) == Return(580, 140, 500)
    assert revised_legs[:-1] == legs[:-1]
    assert snapshot(changed) != snapshot(WINDOWS)


def test_pilot_rejects_altered_fixed_source_even_if_lifetime_mean_is_unchanged(monkeypatch):
    first = replace(WINDOWS[0], signal=replace(WINDOWS[0].signal, volume=21101))
    altered = (first, *WINDOWS[1:])
    assert evaluate(altered) == evaluate(WINDOWS)
    monkeypatch.setattr(pilot_holdout, "WINDOWS", altered)
    with pytest.raises(ValueError, match="快照"):
        historical_study()


def test_contract_includes_failed_and_blocked_attempts_without_a_trade():
    result, reads, blocked = historical_study()
    study = PilotStudy.model_validate(result)
    assert study.verified and study.status == "failed" and study.orderCount == 0
    assert [c.bp for c in study.costs] == [80, 30, 30]
    assert [v.status for v in study.lineage] == ["failed", "blocked", "waiting"]
    assert reads == 1 and blocked
    assert study.samples[1].volumeShares == 2 * study.samples[1].baseShares
    assert all(row.signalDate < row.entryDate < row.exitDate for row in study.samples)
    by_cost = {row.costBp: row.excessBp for row in study.sensitivity}
    assert (by_cost[59], by_cost[60], by_cost[140]) == (1, 0, -80)
    result["samples"].clear()
    assert len(historical_study()[0]["samples"]) == 6


@pytest.mark.parametrize(
    "change",
    [
        dict(volume=19999),
        dict(volume=True),
        dict(preceding=(1, 2)),
        dict(preceding=(1, 2, 0, 4, 5)),
        dict(symbol="DEMO01"),
        dict(symbol="TEST02"),
        dict(available=WINDOWS[0].signal.published + timedelta(minutes=20, seconds=1)),
        dict(available=WINDOWS[0].signal.published),
        dict(published=WINDOWS[0].signal.received + timedelta(seconds=1)),
        dict(available=WINDOWS[0].signal.available.replace(tzinfo=None)),
    ],
)
def test_late_out_of_scope_and_unavailable_inputs_never_enter_the_signal(change):
    first = WINDOWS[0]
    bad = (replace(first, signal=replace(first.signal, **change)), *WINDOWS[1:])
    for check in (evaluate, replicate):
        with pytest.raises(ValueError):
            check(bad)


@pytest.mark.parametrize(
    "change",
    [
        dict(entry=0),
        dict(exit=True),
        dict(benchmark_entry=-1),
        dict(benchmark_exit=1.3),
        dict(entry_day=WINDOWS[0].signal.day),
        dict(exit_day=WINDOWS[0].entry_day),
    ],
)
def test_missing_price_wrong_unit_and_same_close_entry_fail(change):
    with pytest.raises(ValueError):
        evaluate((replace(WINDOWS[0], **change), *WINDOWS[1:]))


def test_repeated_missed_and_overlapping_samples_do_not_improve_a_score():
    for tape in (
        WINDOWS[:-1],
        WINDOWS[::-1],
        (WINDOWS[0], *WINDOWS[:-1]),
        (WINDOWS[0], replace(WINDOWS[0], key="renamed"), *WINDOWS[2:]),
    ):
        with pytest.raises(ValueError):
            evaluate(tape)


def test_claim_covers_renames_and_partial_overlap_even_after_reopening(tmp_path, monkeypatch):
    target = tmp_path / "private.sqlite"
    with closing(sqlite3.connect(target)) as db:
        original = release(db, "op-1", "v1", WINDOWS)
    # Simulate losing the reply after the disclosure transaction committed.
    with closing(sqlite3.connect(target)) as db:
        monkeypatch.setattr(pilot_holdout, "evaluate", lambda _: pytest.fail("recomputed"))
        assert release(db, "op-1", "v1", WINDOWS) == original
        renamed = tuple(replace(row, key=f"other-{i}") for i, row in enumerate(WINDOWS))
        with pytest.raises(ValueError, match="原申请号"):
            release(db, "op-1", "v1", renamed)
        with pytest.raises(AlreadySeen):
            release(db, "op-2", "new-team-copy", renamed)
        # Merely sliding a signal forward one session still consumes a used interval.
        signal = WINDOWS[0].signal
        later = replace(
            signal,
            day=WINDOWS[0].entry_day,
            published=signal.published + timedelta(days=1),
            received=signal.received + timedelta(days=1),
            available=signal.available + timedelta(days=1),
        )
        moved = replace(
            WINDOWS[0],
            signal=later,
            entry_day=WINDOWS[0].entry_day + timedelta(days=3),
            exit_day=WINDOWS[0].exit_day + timedelta(days=1),
        )
        with pytest.raises(AlreadySeen):
            release(db, "moved", "v3", (moved, *WINDOWS[1:]))
        # The first window is new, the second overlaps. No partial claim persists.
        first = replace(WINDOWS[0], signal=replace(WINDOWS[0].signal, symbol="TEST03"))
        last = replace(WINDOWS[-1], signal=replace(WINDOWS[-1].signal, symbol="TEST01"))
        with pytest.raises(AlreadySeen):
            release(db, "op-3", "v2", (first, *WINDOWS[1:-1], last))
        assert db.execute("SELECT count(*) FROM pilot_scope").fetchone()[0] == 6
        assert db.execute("SELECT count(*) FROM pilot_result").fetchone()[0] == 1


def test_failure_before_commit_rolls_back_every_claim(monkeypatch):
    with closing(sqlite3.connect(":memory:")) as db:
        with monkeypatch.context() as patch:
            patch.setattr(pilot_holdout, "evaluate", lambda _: 1 / 0)
            with pytest.raises(ZeroDivisionError):
                release(db, "op-1", "v1", WINDOWS)
        assert release(db, "op-1", "v1", WINDOWS)[0].net == 420
        assert db.execute("SELECT count(*) FROM pilot_scope").fetchone()[0] == 6


@pytest.mark.parametrize("same_request", [True, False])
def test_parent_and_child_race_for_one_holdout(tmp_path, same_request):
    path = tmp_path / "private.sqlite"
    barrier = Barrier(2)

    def compete(i):
        with closing(sqlite3.connect(path)) as db:
            barrier.wait(timeout=5)
            try:
                result, _ = release(db, f"operation-{i}", f"v{i}", WINDOWS)
                return result.net
            except AlreadySeen:
                return -1

    with ThreadPoolExecutor(max_workers=2) as executor:
        scores = list(executor.map(compete, (1, 1 if same_request else 2)))
    assert sorted(scores) == ([420, 420] if same_request else [-1, 420])
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT COUNT(*) FROM pilot_result").fetchone()[0] == 1


@pytest.mark.parametrize(
    "parameter", ["HYPOTHESIS", "SIGNAL_RULE", "BENCHMARK", "FAILURE_RULE", "SENSITIVITY"]
)
def test_frozen_declaration_cannot_be_rewritten_after_observation(monkeypatch, parameter):
    monkeypatch.setattr("services.quant.pilot_study." + parameter, "changed")
    with pytest.raises(ValueError, match="快照"):
        historical_study()
