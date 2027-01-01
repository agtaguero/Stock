"""B-IMPACT / 1. A disposable process with a five-item catalog and a closed reply format.

Child startup and preparation have an outer deadline, independent of its shorter
calculation alarm. The caller never passes a file, text, credential or IPC handle.
"""

import os
import signal
import subprocess
import sys
from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal
from enum import StrEnum
from pathlib import Path

from .p2_impact import CHECKS, MARKS


class Probe(StrEnum):
    ORIGINAL = "B"
    SENSITIVITY = "D"
    MEMORY = "M"
    TIME = "T"
    POLICY = "P"


class Result(StrEnum):
    VERIFIED = "verified"
    DENIED = "denied"
    TIMEOUT = "timeout"
    MEMORY = "memory"
    UNAVAILABLE = "unavailable"
    INVALID = "invalid"
    SUPERVISOR = "supervisor"
    EXIT = "exit"


EXPECTED = {
    Probe.ORIGINAL: Result.VERIFIED,
    Probe.SENSITIVITY: Result.VERIFIED,
    Probe.MEMORY: Result.MEMORY,
    Probe.TIME: Result.TIMEOUT,
    Probe.POLICY: Result.DENIED,
}


@dataclass(frozen=True, slots=True)
class Reading:
    result: Result
    values: tuple[int, ...] = ()


def reference(probe: Probe) -> tuple[int, ...]:
    """Recompute using decimal division on the supervisor side. No ex-post mark."""
    if type(probe) is not Probe or probe not in (Probe.ORIGINAL, Probe.SENSITIVITY):
        raise ValueError("需要已登记的算例")
    extra = 34 if probe is Probe.ORIGINAL else 38
    return tuple(
        int(
            (Decimal(m.view.size) / Decimal(m.view.minute_volume) * 400).to_integral_value(
                rounding=ROUND_CEILING
            )
        )
        + m.view.half_spread
        + (extra if m.view.small else 0)
        for m in MARKS
    )


def _match(probe: Probe, code: int, output: bytes) -> Reading:
    if code == 77 and not output:
        return Reading(Result.UNAVAILABLE)
    if not output.startswith(b"I1/") or len(output) > 195:
        return Reading(Result.INVALID)
    data = output[3:]
    if code:
        if not data and probe is Probe.POLICY and code == -signal.SIGSYS:
            return Reading(Result.DENIED)
        if not data and probe is Probe.TIME and code == -signal.SIGALRM:
            return Reading(Result.TIMEOUT)
        return Reading(Result.EXIT)
    if probe is Probe.MEMORY and data == b"memory":
        return Reading(Result.MEMORY)
    if probe in (Probe.ORIGINAL, Probe.SENSITIVITY):
        expected = reference(probe)
        words = [str(value) for value in expected]
        if probe is Probe.ORIGINAL:
            words.extend(
                str(x.impact) if x.impact is not None else x.reason
                for x in (c.expected for c in CHECKS)
            )
        if data == ",".join(words).encode("ascii"):
            return Reading(Result.VERIFIED, expected)
    return Reading(Result.INVALID)


def _command() -> list[str]:
    if getattr(sys, "frozen", False):
        return [sys.executable, "--impact-core"]
    return [
        sys.executable,
        "-I",
        "-B",
        "-S",
        str(Path(__file__).resolve().with_name("p2_impact_child.py")),
    ]


def measure(probe: Probe) -> Reading:
    if type(probe) is not Probe:
        raise ValueError("只允许固定的资源复核项目")
    if sys.platform != "linux" or os.uname().machine != "x86_64":
        return Reading(Result.UNAVAILABLE)
    try:
        # A fresh executable, no shell, no working data directory, no inherited
        # environment. A fixed trusted program writes at most 195 bytes on one pipe.
        p = subprocess.run(
            _command(),
            input=probe.value.encode("ascii"),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=False,
            cwd="/",
            env={},
            timeout=8,
            close_fds=True,
        )
    except subprocess.TimeoutExpired:
        return Reading(Result.SUPERVISOR)
    except OSError:
        return Reading(Result.UNAVAILABLE)
    return _match(probe, p.returncode, p.stdout)
