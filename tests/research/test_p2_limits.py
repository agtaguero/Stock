"""Real disposable checks plus independent tests of supervision and journal boundaries."""

import multiprocessing
import os
import signal
import subprocess
import sys
from dataclasses import fields
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from pydantic import ValidationError

from packages.contracts.pilot_resources import ImpactLimits
from services.research import p2_limit_book as book
from services.research import p2_limits as limits
from services.research.p2_impact_program import PROBES, TRADES
from services.research.p2_limit_book import LimitBook
from services.research.p2_limit_trial import run_limits
from services.research.p2_limits import EXPECTED, Probe, Reading, Result, measure, reference

AT = datetime(2027, 1, 12, 1, tzinfo=UTC)
B = (40, 60, 80, 74, 94, 114)
D = (40, 60, 80, 78, 98, 118)
SYSTEM = sys.platform == "linux" and os.uname().machine == "x86_64"
HOST = pytest.mark.skipif(not SYSTEM, reason="Linux x86_64 test")
GOOD = dict(
    version="B-IMPACT/1",
    state="verified",
    b=list(B),
    d=list(D),
    boundaries=14,
    outcomes=["verified", "verified", "memory", "timeout", "denied"],
    revoked=True,
)


def good(p: Probe) -> Reading:
    return Reading(EXPECTED[p], {Probe.ORIGINAL: B, Probe.SENSITIVITY: D}.get(p, ()))


def test_pretrade_inputs_only_and_decimal_reference():
    assert len(PROBES) == 14 and len(TRADES) == 6
    for row in (*TRADES, *PROBES):
        assert {f.name for f in fields(row)} == {
            "size",
            "minute_volume",
            "half_spread",
            "small",
            "halted",
            "at_limit",
        }
    assert reference(Probe.ORIGINAL) == B and reference(Probe.SENSITIVITY) == D
    assert sum(B) == 77 * 6 and sum(D) == 79 * 6
    with pytest.raises(ValueError):
        reference(Probe.TIME)


@HOST
def test_measured_inside_worker_and_unchanged_parent(tmp_path, monkeypatch):
    import resource
    from tempfile import gettempdir

    keys = (
        resource.RLIMIT_AS,
        resource.RLIMIT_CPU,
        resource.RLIMIT_NPROC,
        resource.RLIMIT_CORE,
        resource.RLIMIT_FSIZE,
    )
    before = [resource.getrlimit(k) for k in keys]
    env = dict(os.environ)
    marker = Path(gettempdir())
    source = (TRADES, PROBES)
    comparisons = {tmp_path / key: key.encode("ascii") for key in ("team", "model", "deliveries")}
    for path, content in comparisons.items():
        path.write_bytes(content)
        path.chmod(0o400)
    runs = []
    original = subprocess.run

    def inspect(cmd, **kwargs):
        assert "PRIVATE" not in repr((cmd, kwargs))
        assert kwargs["env"] == {} and kwargs["cwd"] == "/" and kwargs["close_fds"] is True
        assert kwargs["stderr"] == subprocess.DEVNULL and kwargs["stdout"] == subprocess.PIPE
        assert kwargs["timeout"] == 8 and "pass_fds" not in kwargs and not kwargs.get("shell")
        assert cmd[:4] == [sys.executable, "-I", "-B", "-S"]
        assert Path(cmd[-1]).name == "p2_impact_child.py"
        run = original(cmd, **kwargs)
        runs.append((kwargs["input"], run.returncode, run.stdout))
        return run

    with monkeypatch.context() as changed:
        changed.chdir(tmp_path)
        changed.setenv("GUANCHAO_TOKEN", "PRIVATE")
        changed.setattr(subprocess, "run", inspect)
        report = run_limits()
    assert report == GOOD
    assert ImpactLimits.model_validate(report).model_dump() == GOOD
    assert [r[:2] for r in runs] == [
        (b"B", 0),
        (b"D", 0),
        (b"M", 0),
        (b"T", -signal.SIGALRM),
        (b"P", -signal.SIGSYS),
    ]
    assert all(r[2].startswith(b"I1/") for r in runs)
    assert len(runs[0][2].split(b",")) == 20
    assert [r[2] for r in runs[-3:]] == [b"I1/memory", b"I1/", b"I1/"]
    assert [resource.getrlimit(k) for k in keys] == before and env == dict(os.environ)
    assert Path(gettempdir()) == marker and source == (TRADES, PROBES)
    assert {p: p.read_bytes() for p in tmp_path.iterdir()} == comparisons
    assert all((p.stat().st_mode & 0o777) == 0o400 for p in comparisons)


@HOST
@pytest.mark.parametrize("wire", [b"", b"X", b"BD", b"B\n", b"code", b"\0", b"\xff"])
def test_child_only_accepts_one_registered_byte(wire):
    result = subprocess.run(
        limits._command(), input=wire, capture_output=True, cwd="/", env={}, check=False, timeout=8
    )
    assert (result.returncode, result.stdout, result.stderr) == (64, b"", b"")


@pytest.mark.parametrize("value", ["B", b"B", 1, None, {}, [], True, "P", Probe])
def test_caller_rejects_strings_and_untyped_inputs(value):
    with pytest.raises(ValueError):
        measure(value)


@pytest.mark.parametrize("where", list(Probe))
@pytest.mark.parametrize(
    "failure", [Result.INVALID, Result.UNAVAILABLE, Result.EXIT, Result.SUPERVISOR]
)
def test_stops_at_first_failure_and_preserves_completed_prefix(where, failure, monkeypatch):
    calls = []

    def partial(probe):
        calls.append(probe)
        return Reading(failure) if probe is where else good(probe)

    monkeypatch.setattr(book, "measure", partial)
    report = ImpactLimits.model_validate(run_limits())
    i = list(Probe).index(where)
    assert calls == list(Probe)[: i + 1]
    assert report.outcomes == GOOD["outcomes"][:i] + [failure.value] + ["skipped"] * (4 - i)
    assert not report.revoked and report.state == "incomplete"
    assert report.b == (list(B) if i else []) and report.d == (list(D) if i > 1 else [])
    assert report.boundaries == (14 if i else 0)


@pytest.mark.parametrize(
    "patch",
    [
        {"version": "1"},
        {"state": "incomplete"},
        {"b": list(D)},
        {"b": [40.0, *B[1:]]},
        {"d": list(D[:-1])},
        {"b": [True, *B[1:]]},
        {"d": [-1, *D[1:]]},
        {"boundaries": 13},
        {"revoked": False},
        {"revoked": 1},
        {"extra": "PRIVATE"},
        {"outcomes": []},
        {"outcomes": ["memory"] * 5},
        {"outcomes": ["unavailable"] * 5},
        {"outcomes": ["verified", "verified", "memory", "timeout", "skipped"]},
        {"outcomes": ["verified", "verified", "memory", "timeout", "invalid"]},
    ],
)
def test_contract_binds_receipt_to_fixed_steps(patch):
    with pytest.raises(ValidationError):
        ImpactLimits.model_validate({**GOOD, **patch})


@HOST
@pytest.mark.parametrize(
    ("probe", "code", "out", "failure"),
    [
        (Probe.ORIGINAL, 77, b"", Result.UNAVAILABLE),
        (Probe.TIME, -signal.SIGALRM, b"", Result.INVALID),
        (Probe.POLICY, -signal.SIGSYS, b"", Result.INVALID),
        (Probe.POLICY, -signal.SIGALRM, b"I1/", Result.EXIT),
        (Probe.TIME, -signal.SIGSYS, b"I1/", Result.EXIT),
        (Probe.POLICY, -signal.SIGSYS, b"I1/ok", Result.EXIT),
        (Probe.TIME, 0, b"I1/", Result.INVALID),
        (Probe.MEMORY, 0, b"I1/memory\n", Result.INVALID),
        (Probe.MEMORY, 77, b"I1/memory", Result.EXIT),
        (Probe.MEMORY, 0, b"I1/" + b"a" * 193, Result.INVALID),
        (Probe.ORIGINAL, 0, b"I1/40,60,80,74,94,114", Result.INVALID),
        (Probe.SENSITIVITY, 0, b"I1/40,60,80,74,94,114", Result.INVALID),
        (Probe.SENSITIVITY, 1, b"I1/40,60,80,78,98,118", Result.EXIT),
    ],
)
def test_no_success_from_signal_alone_partial_or_extra_output(probe, code, out, failure):
    assert limits._match(probe, code, out) == Reading(failure)


@HOST
@pytest.mark.parametrize(
    ("exception", "expect"),
    [
        (OSError("PRIVATE"), Result.UNAVAILABLE),
        (subprocess.TimeoutExpired("PRIVATE", 8), Result.SUPERVISOR),
    ],
)
def test_outer_deadline_and_startup_errors_are_distinct(monkeypatch, exception, expect):
    def fail(*args, **kwargs):
        raise exception

    monkeypatch.setattr(subprocess, "run", fail)
    assert measure(Probe.TIME) == Reading(expect)


def test_unsupported_platform_does_not_start_a_worker(monkeypatch):
    monkeypatch.setattr(sys, "platform", "unavailable")
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("must not spawn"))
    assert measure(Probe.ORIGINAL) == Reading(Result.UNAVAILABLE)


def prime(q: LimitBook, first=1):
    assert not q.approve(AT)
    for request, probe in enumerate(Probe, first):
        assert q.plan(request, probe, AT).state == "queued"
        assert q.run(request, AT).state == EXPECTED[probe].value
    assert q.approve(AT)


@pytest.mark.parametrize(
    "bad",
    [
        None,
        Reading(Result.VERIFIED),
        Reading(Result.DENIED),
        Reading(Result.VERIFIED, D),
        Reading(Result.VERIFIED, (40.0, *B[1:])),
        Reading(Result.EXIT, B),
    ],
)
def test_malformed_readings_stop_remaining_queue(tmp_path, monkeypatch, bad):
    monkeypatch.setattr(book, "measure", lambda _: bad)
    with LimitBook(tmp_path) as q:
        q.begin(AT)
        q.plan(1, Probe.ORIGINAL, AT)
        q.plan(2, Probe.MEMORY, AT)
        assert q.run(1, AT).state == "invalid"
        assert q.get(2).state == "revoked" and not q.get(1).values
        with pytest.raises(ValueError):
            q.approve(AT)


def test_double_registration_early_stop_and_fresh_approval(tmp_path, monkeypatch):
    calls = []

    def spy(probe):
        calls.append(probe)
        return good(probe)

    monkeypatch.setattr(book, "measure", spy)
    with LimitBook(tmp_path) as q:
        with pytest.raises(ValueError):
            q.plan(1, Probe.ORIGINAL, AT)
        q.begin(AT)
        first = q.plan(1, Probe.ORIGINAL, AT, trial=True)
        assert first.state == "blocked"
        assert q.plan(1, Probe.ORIGINAL, AT, trial=True) == first
        for i in (True, 1.0, 0, 65, "1"):
            with pytest.raises(ValueError):
                q.run(i, AT)
        for p in (Probe.MEMORY, Probe.TIME, Probe.POLICY):
            with pytest.raises(ValueError):
                q.plan(2, p, AT, trial=True)
        with pytest.raises(ValueError):
            q.plan(1, Probe.SENSITIVITY, AT, trial=True)
        with pytest.raises(ValueError):
            q.plan(1, Probe.ORIGINAL, AT)
        with pytest.raises(ValueError):
            q.begin(AT)
        with pytest.raises(ValueError):
            q.plan(2, Probe.ORIGINAL, AT - timedelta(seconds=1))
        prime(q, 2)
        assert q.run(1, AT) == first
        with pytest.raises(ValueError):
            q.plan(7, Probe.MEMORY, AT)
        q.plan(7, Probe.SENSITIVITY, AT, trial=True)
        verified = q.run(7, AT)
        assert verified.values == D and q.run(7, AT) == verified
        q.plan(8, Probe.ORIGINAL, AT, trial=True)
        q.stop(AT)
        assert q.get(8).state == "revoked"
        with pytest.raises(ValueError):
            q.run(8, AT)
    with LimitBook(tmp_path) as other:
        other.begin(AT)
        assert not other.approve(AT)
        prime(other, 9)
        assert other.run(8, AT).state == "revoked" and other.run(1, AT) == first
        assert other.run(7, AT) == verified
        assert other.run(14, AT) is None and len(other.journal()) == 13
    assert calls == [*Probe, Probe.SENSITIVITY, *Probe]


@pytest.mark.parametrize("intervention", ["stop", "takeover", "restore", "exception"])
def test_during_calculation_release_and_commit_are_separate(tmp_path, monkeypatch, intervention):
    monkeypatch.setattr(book, "measure", good)
    recovery = tmp_path / "copy"
    recovery.mkdir()
    with LimitBook(tmp_path) as q, LimitBook(tmp_path) as other:
        q.begin(AT)
        prime(q)
        q.plan(6, Probe.ORIGINAL, AT, trial=True)
        q.plan(7, Probe.SENSITIVITY, AT, trial=True)

        def race(probe):
            assert q.get(6).state == "running" and q.run(7, AT).state == "queued"
            if intervention == "stop":
                q.stop(AT)
            elif intervention == "takeover":
                other.begin(AT)
            elif intervention == "restore":
                q.restore(recovery)
            else:
                raise ValueError("PRIVATE")
            return good(probe)

        monkeypatch.setattr(book, "measure", race)
        row = q.run(6, AT)
        if intervention == "restore":
            assert row.state == "verified" and row.values == B
            assert q.get(7).state == "queued"
            with LimitBook(recovery) as copy:
                copy.begin(AT)
                assert not copy.approve(AT)
                assert copy.plan(8, Probe.ORIGINAL, AT, trial=True).state == "blocked"
                assert all(copy.run(k, AT).state == "revoked" for k in (6, 7))
                assert copy.get(1).values == B and copy.get(2).values == D
                with pytest.raises(FileExistsError):
                    q.restore(recovery)
        else:
            state = {"stop": "revoked", "takeover": "interrupted", "exception": "exit"}[
                intervention
            ]
            assert row.state == state and not row.values and "PRIVATE" not in repr(q.journal())
            assert q.get(7).state == ("interrupted" if intervention == "takeover" else "revoked")
            with pytest.raises(ValueError):
                q.run(7, AT)


def abrupt(folder: Path, point: str):
    # Actual process death at the queue boundaries, using deterministic readings so
    # that the interruption is independent of the host's filter availability.
    book.measure = good
    with LimitBook(folder) as q:
        q.begin(AT)
        prime(q)
        q.plan(6, Probe.ORIGINAL, AT, trial=True)
        q.plan(7, Probe.SENSITIVITY, AT, trial=True)
        if point == "running":
            book.measure = lambda _: os._exit(83)
        if point != "queued":
            assert q.run(6, AT).values == B
        if point == "stopped":
            q.stop(AT)
        os._exit(83)


@pytest.mark.parametrize(
    ("point", "prior", "after", "remaining"),
    [
        ("queued", "queued", "interrupted", "interrupted"),
        ("running", "running", "interrupted", "interrupted"),
        ("finished", "verified", "verified", "interrupted"),
        ("stopped", "verified", "verified", "revoked"),
    ],
)
def test_abrupt_owner_exit_no_replay_or_restored_permission(
    tmp_path, point, prior, after, remaining, monkeypatch
):
    process = multiprocessing.get_context("spawn").Process(target=abrupt, args=(tmp_path, point))
    process.start()
    process.join(timeout=15)
    if process.is_alive():
        process.kill()
        process.join(timeout=5)
        pytest.fail("worker did not exit")
    assert process.exitcode == 83
    monkeypatch.setattr(book, "measure", good)
    with LimitBook(tmp_path) as q:
        assert q.get(6).state == prior
        with pytest.raises(ValueError):
            q.run(7, AT)
        q.begin(AT)
        assert not q.approve(AT)
        assert q.plan(8, Probe.ORIGINAL, AT, trial=True).state == "blocked"
        prime(q, 9)
        monkeypatch.setattr(book, "measure", lambda _: pytest.fail("must not replay"))
        assert q.run(6, AT).state == after
        assert q.get(6).values == (B if after == "verified" else ())
        assert q.run(7, AT).state == remaining and q.run(8, AT).state == "blocked"
