"""Offline P2.4/P2.6 checks. No real accounts, market data or external clients."""

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import pytest
from pydantic import ValidationError

from packages.contracts.pilot_resources import PilotResources
from services.research import pilot_resources, pilot_tools
from services.research.pilot_resources import (
    DailyQueue,
    Rejected,
    Request,
    run_resources,
    run_resources_worker,
)
from services.research.pilot_tools import Refused, ToolLimits, run_builtin


def test_fixture_is_closed_reproducible_and_has_no_io_or_process_side_effects(monkeypatch):
    def fail(*args, **kwargs):
        pytest.fail("a static calculation must not use files, processes, sockets or databases")

    for path in (
        "builtins.open",
        "os.open",
        "socket.getaddrinfo",
        "socket.socket.connect",
        "subprocess.Popen",
        "sqlite3.connect",
    ):
        monkeypatch.setattr(path, fail)
    if sys.platform == "linux":
        monkeypatch.setattr("resource.setrlimit", fail)
    before = pilot_tools._SAMPLE
    result = run_resources()
    assert result == run_resources() == PilotResources.model_validate(result).model_dump()
    assert result["comparisonBefore"] == result["comparisonAfter"] == 45
    assert (result["initialFree"], result["grantedE"], result["remainingFree"]) == (35, 10, 25)
    assert (result["peakRunning"], result["peakQueued"]) == (2, 2)
    assert [result[k] for k in ("completed", "failed", "cancelled", "unknown")] == [1] * 4
    assert result["duplicateBlocked"] and result["disabledBlocked"]
    assert result["resultBp"] == 2500
    assert result["spentFen"] == result["externalRequests"] == 0
    assert pilot_tools._SAMPLE == before
    with pytest.raises(TypeError):
        run_resources(source="arbitrary")
    with pytest.raises(RuntimeError):
        run_resources_worker()


def test_report_cannot_mask_comparison_drift_extra_calls_or_missing_checks():
    valid = run_resources()
    for change in (
        {"total": True},
        {"completed": "1"},
        {"unknown": 0},
        {"peakRunning": 3},
        {"comparisonAfter": 35},
        {"remainingFree": 35},
        {"duplicateBlocked": 1},
        {"mode": "sandbox"},
        {"resultBp": 25},
        {"externalRequests": 1},
        {"spentFen": False},
        {"checks": ["code"] * 5},
        {"pid": 1},
        {"path": "hidden"},
    ):
        with pytest.raises(ValidationError):
            PilotResources.model_validate(valid | change)


def test_tools_accept_only_known_calculations_and_fixed_input():
    assert run_builtin("mean_excess") == (120 - 50 + 40 + 70) // 4
    assert run_builtin("loss_share") == 10_000 // 4
    for attempted in ("network", "write", "source()", "fetch", "./path", "", b"loss_share", {}):
        with pytest.raises(Refused) as blocked:
            run_builtin(attempted)
        assert blocked.value.code == (attempted if attempted in ("network", "write") else "code")
        with pytest.raises(Refused):
            Request(1, "A", attempted)
    with pytest.raises(TypeError):
        run_builtin("loss_share", source=b"other")
    for change in (
        dict(input_bytes=17),
        dict(input_bytes=-1),
        dict(wall_ns=True),
        dict(wall_ns=250_000_001),
    ):
        with pytest.raises(ValueError):
            ToolLimits(**change)


def test_input_size_checked_before_decode_and_timeout_checked_before_commit(monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(pilot_tools, "iter_unpack", lambda *_: pytest.fail("unexpected decode"))
        with pytest.raises(Refused) as memory:
            run_builtin("loss_share", ToolLimits(input_bytes=15))
        assert memory.value.code == "memory"
    ticks = iter([10, 11, 12, 13, 14, 15])
    monkeypatch.setattr(pilot_tools, "monotonic_ns", lambda: next(ticks))
    with pytest.raises(Refused) as late:
        run_builtin("loss_share", ToolLimits(wall_ns=5))
    assert late.value.code == "timeout"


def test_institution_and_controlled_pools_cannot_be_moved_or_overdrawn():
    q = DailyQueue()
    assert [q.allowance(t) for t in ("institution", "A", "B", "C", "D", "E")] == [
        10,
        15,
        15,
        15,
        10,
        0,
    ]
    for owner, units in (("E", 36), ("E", True), ("E", 0), ("A", 1), ("D", 1)):
        with pytest.raises(Rejected):
            q.grant(owner, units)
    with pytest.raises(Rejected):
        q.submit(Request(1, "E", "loss_share"))
    assert q.free == 35 and q.grant("E", 10)
    assert not q.grant("E", 10) and q.free == 25
    with pytest.raises(Rejected):
        q.grant("E", 11)
    with pytest.raises(Rejected):
        Request(1, "A", "mean_excess")
    with pytest.raises(Rejected):
        Request(1, "E", "mean_excess", comparison=True)
    with pytest.raises(Rejected):
        Request(1, "A", "mean_excess", ToolLimits(wall_ns=1), True)
    for i in range(15):
        q.submit(Request(i + 1, "A", "mean_excess", comparison=True))
    with pytest.raises(Rejected):
        q.submit(Request(16, "A", "mean_excess", comparison=True))
    assert q.available("A") == 0 and q.available("B") == q.available("C") == 15
    assert q.comparison == 45 and q.free == 25


def test_fifo_cancellation_ownership_and_disable_do_not_leak_slots():
    q = DailyQueue()
    jobs = [Request(i, "D", "mean_excess") for i in range(1, 5)]
    for job in jobs:
        assert q.submit(job).phase == "queued"
    assert q.available("D") == 6
    assert q.dispatch().request == jobs[0] and q.dispatch().request == jobs[1]
    assert q.dispatch() is None
    with pytest.raises(Rejected):
        q.cancel(Request(1, "institution", "mean_excess"))
    assert q.cancel(jobs[2]).phase == "cancelled"
    assert q.cancel(jobs[2]).phase == "cancelled"
    assert q.available("D") == 7
    assert q.execute(jobs[0]).result_bp == 45
    assert q.dispatch().request == jobs[3]
    assert q.cancel(jobs[3]).phase == "unknown"
    assert q.available("D") == 7
    q.disable("D")
    assert not q.available("D") and not q.dispatch()
    assert q.counts() == {"unknown": 2, "completed": 1, "cancelled": 1}
    with pytest.raises(Rejected):
        q.execute(jobs[1])
    with pytest.raises(Rejected):
        q.submit(Request(5, "D", "mean_excess"))
    assert q.comparison == 45 and q.free == 35


def test_unknown_remains_reserved_until_late_receipt_even_after_disable(monkeypatch):
    q = DailyQueue()
    q.grant("E", 10)
    job = Request(1, "E", "loss_share")
    for task in (job, Request(2, "D", "loss_share"), Request(3, "institution", "mean_excess")):
        q.submit(task)
    assert q.dispatch().request == job
    assert q.dispatch().request.key == 2
    missing = q.execute(job, lose_receipt=True)
    assert missing.phase == "unknown" and missing.result_bp is None
    monkeypatch.setattr(pilot_resources, "run_builtin", lambda *_: pytest.fail("executed twice"))
    assert q.submit(job) == missing and q.available("E") == 9
    with pytest.raises(Rejected):
        q.submit(Request(1, "E", "mean_excess"))
    with pytest.raises(Rejected):
        q.execute(job)
    q.disable("E")
    assert q.dispatch() is None
    late = q.reconcile(job)
    assert late.phase == "completed" and late.result_bp is None
    assert q.reconcile(job) == late
    assert q.dispatch().request.key == 3 and q.free == 25


@pytest.mark.parametrize(
    "error,reason",
    [(MemoryError, "memory"), (TimeoutError, "timeout"), (RuntimeError, "internal")],
)
def test_runner_failure_is_terminal_and_sanitized(monkeypatch, error, reason):
    def fail(*args):
        raise error("sensitive test text")

    monkeypatch.setattr(pilot_resources, "run_builtin", fail)
    q = DailyQueue()
    request = Request(1, "D", "loss_share")
    q.submit(request)
    q.dispatch()
    receipt = q.execute(request)
    assert receipt.phase == "failed" and receipt.reason == reason
    assert "sensitive" not in str(receipt)
    assert q.available("D") == 9 and q.submit(request) == receipt
    with pytest.raises(Rejected):
        q.execute(request)


def test_atomic_duplicate_claim_dispatch_race_and_single_execution():
    queue = DailyQueue()
    first = Request(1, "D", "loss_share")
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sum(pool.map(lambda _: queue.grant("E", 10), range(8))) == 1
        list(pool.map(lambda _: queue.submit(first), range(8)))
        assert queue.available("D") == 9
        for i in range(2, 6):
            queue.submit(Request(i, "D", "loss_share"))
        active = list(pool.map(lambda _: queue.dispatch(), range(8)))
        assert sorted(x.request.key for x in active if x) == [1, 2]

        def once(_):
            try:
                return queue.execute(first).result_bp
            except Rejected:
                return None

        assert list(pool.map(once, range(8))).count(2500) == 1
    assert queue.counts() == {"completed": 1, "running": 1, "queued": 3}


@pytest.mark.skipif(sys.platform != "linux", reason="Linux process limit evidence only")
def test_process_caps_apply_to_a_disposable_worker_and_restore_afterward():
    # No large allocation, process creation, busy loop or filesystem write is needed.
    source = """
import json, resource, math, time
from services.research import pilot_resources as module
keys = [resource.RLIMIT_CPU, resource.RLIMIT_AS, resource.RLIMIT_FSIZE,
        resource.RLIMIT_CORE, resource.RLIMIT_NPROC]
def limits():
    return [resource.getrlimit(k) for k in keys]
before = limits()
original = module.run_resources
def inspect():
    actual = limits()
    assert all(0 <= limit[0] < 2**32 for limit in actual)
    assert actual[0][0] <= math.ceil(time.process_time()) + 2
    assert actual[1][0] <= 512 * 1024 * 1024
    assert [x[0] for x in actual[2:]] == [0, 0, 0]
    assert [x[1] for x in actual] == [x[1] for x in before]
    return original()
module.run_resources = inspect
result = module.run_resources_worker()
assert limits() == before
def fail():
    raise RuntimeError("fixture")
module.run_resources = fail
try:
    module.run_resources_worker()
except RuntimeError:
    assert limits() == before
else:
    raise AssertionError("failed resource job should not publish a report")
print(json.dumps(result))
"""
    child = subprocess.run(
        [sys.executable, "-c", source, "--worker"],
        check=True,
        capture_output=True,
        timeout=30,
        env={"PYTHONDONTWRITEBYTECODE": "1"},
    )
    assert json.loads(child.stdout) == run_resources()
    assert not child.stderr


def test_disabling_pending_team_cancels_waiters_and_reconciles_a_failure_only_once():
    queue = DailyQueue()
    first = Request(1, "D", "loss_share", ToolLimits(wall_ns=0))
    waiting = Request(2, "D", "mean_excess")
    queue.submit(first)
    queue.submit(waiting)
    queue.dispatch()
    assert queue.execute(first, lose_receipt=True).phase == "unknown"
    queue.disable("D")
    assert queue.submit(waiting).phase == "cancelled"
    assert queue.dispatch() is None and queue.counts() == {"unknown": 1, "cancelled": 1}
    reconciled = queue.reconcile(first)
    assert reconciled.phase == "failed" and reconciled.reason == "timeout"
    assert not reconciled.result_bp and queue.reconcile(first) == reconciled
    assert queue.counts() == {"failed": 1, "cancelled": 1}
    assert queue.comparison == 45 and queue.free == 35
