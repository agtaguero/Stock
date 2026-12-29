"""Process entry points. Core owns job scheduling, permissions and result storage."""

import sys
from collections.abc import Sequence
from pathlib import Path
from time import perf_counter_ns, process_time_ns

from .datasets import SPLIT, Fact, Snapshot, freeze, instant, session
from .factors import PriceFactors, minute_volume, price_factors
from .fixtures import AS_OF, MINUTE, MINUTE_DAYS, SYMBOL, sample_snapshot
from .parquet import read_observations
from .returns import DECIMALS


def _resources(started: int, cpu: int) -> dict[str, object]:
    try:
        from resource import RUSAGE_SELF, getrusage

        peak = getrusage(RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)
    except ImportError:
        peak = None
    return {
        "wall_ms": (perf_counter_ns() - started) / 1e6,
        "cpu_ms": (process_time_ns() - cpu) / 1e6,
        "process_peak_rss_bytes": peak,
    }


def _manifest(snapshot: Snapshot) -> dict[str, object]:
    return {
        "dataset_id": snapshot.dataset_id,
        "batch_id": snapshot.batch_id,
        "file_sha256": snapshot.file_sha256,
        "as_of": snapshot.as_of,
        "members": list(snapshot.members),
        "sessions": list(snapshot.sessions),
        "calendar_version": snapshot.calendar_version,
        "rules_version": snapshot.rules_version,
    }


def _report(snapshot: Snapshot, values: PriceFactors) -> dict[str, object]:
    adjusted = any(
        item.field == SPLIT and item.instrument_id == values["instrument_id"]
        for item in snapshot.facts
    )
    return {
        **_manifest(snapshot),
        "parameters": {
            "version": "p0-factors/v1",
            "price_basis": "final_share_basis" if adjusted else "raw_no_splits_supplied",
            "window_sessions": len(snapshot.sessions),
            "return": "simple_gross_pct",
            "std_ddof": 0,
            "annualized": False,
            "output_decimals": DECIMALS,
            "rounding": "half_even",
        },
        **values,
    }


def run_fixture(stress: bool = False, *, as_of: str = AS_OF) -> dict[str, object]:
    """Fixed offline sample. No input paths, network, account handles or model calls."""
    started, cpu = perf_counter_ns(), process_time_ns()
    snapshot = sample_snapshot(as_of)
    prices = price_factors(snapshot, SYMBOL)
    report = _report(snapshot, prices)
    if snapshot.sessions[-1] == MINUTE_DAYS[-1]:
        totals = minute_volume(snapshot, SYMBOL, MINUTE_DAYS, MINUTE)
        report.update(totals)
        report["gaps"] = prices["gaps"] + totals["gaps"]
    else:
        report["volume_ratio"] = None
    report["sample_share_counts"] = [round(100 * n) for n in prices["share_multipliers"]]
    if stress:
        from .load import stress_load

        report["load"] = stress_load()
    report["resources"] = _resources(started, cpu)
    return report


def run_history(
    path: str | Path,
    *,
    batch_id: str,
    sha256: str,
    instrument_id: str,
    sessions: Sequence[str],
    as_of: str,
    splits: Sequence[Fact] = (),
) -> dict[str, object]:
    """Verify a Core-approved, already committed daily batch. No directory lookups."""
    started, cpu = perf_counter_ns(), process_time_ns()
    cutoff = instant(as_of)
    days = tuple(day for day in sessions if session(day) <= cutoff.date())
    if not days or days != tuple(sorted(set(days))):
        raise ValueError("expected an ordered trading calendar through the cutoff")
    if any(row.field != SPLIT or row.instrument_id != instrument_id for row in splits):
        raise ValueError("only share conversions for the requested instrument may be supplied")
    closes = read_observations(
        path, sha256=sha256, instrument_id=instrument_id, start=days[0], end=days[-1]
    )
    snapshot = freeze(
        [*closes, *splits],
        batch_id=batch_id,
        as_of=as_of,
        sessions=days,
        members=[instrument_id],
        file_sha256=sha256,
    )
    report = _report(snapshot, price_factors(snapshot, instrument_id))
    report["resources"] = _resources(started, cpu)
    return report


def run_minute_history(
    path: str | Path,
    *,
    batch_id: str,
    sha256: str,
    instrument_id: str,
    sessions: Sequence[str],
    as_of: str,
    minute: str = MINUTE,
) -> dict[str, object]:
    """Compare one confirmed minute against the same clock on 20 fixed prior sessions."""
    started, cpu = perf_counter_ns(), process_time_ns()
    days = tuple(sessions)
    if len(days) != 21 or days != tuple(sorted(set(days))):
        raise ValueError("expected 21 ordered trading sessions")
    if session(days[-1]) > instant(as_of).date():
        raise ValueError("future minute window")
    rows = read_observations(
        path,
        sha256=sha256,
        instrument_id=instrument_id,
        start=days[0],
        end=days[-1],
        minute=minute,
    )
    snapshot = freeze(
        rows,
        batch_id=batch_id,
        as_of=as_of,
        sessions=days,
        members=[instrument_id],
        file_sha256=sha256,
        rules_version="confirmed-minute/shares/v1",
    )
    return {
        **_manifest(snapshot),
        "instrument_id": instrument_id,
        "parameters": {
            "version": "p0-volume/v1",
            "prior_sessions": 20,
            "output_decimals": DECIMALS,
            "rounding": "half_even",
        },
        **minute_volume(snapshot, instrument_id, days, minute),
        "resources": _resources(started, cpu),
    }
