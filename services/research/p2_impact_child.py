"""One-shot Linux x86_64 worker. Only the five fixed B-IMPACT / 1 probes.

No expression evaluator, arbitrary program, filename, profile, network or account
input. A supervisor recognizes a single success frame only after normal exit.
"""

import ctypes as ct
import errno
import mmap
import os
import resource
import signal
import stat
import sys
import time
from pathlib import Path
from typing import Never

if __name__ == "__main__" and sys.flags.isolated:
    # Development mode runs this exact file with -I -B -S from an empty environment.
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from services.research.p2_impact_program import PROBES, TRADES, Version, estimate, second_pass

_MIB = 1024 * 1024
_LIMIT = 256 * _MIB
_LIB = "/lib/x86_64-linux-gnu/libseccomp.so.2"
# Linux uapi, libseccomp >= 2.5, native ABI only. No filter export or inheritance.
_KILL = 0x80000000
_ALLOW = 0x7FFF0000
_EQUAL = 4
_NNP, _TSYNC = 3, 4


class _Match(ct.Structure):
    _fields_ = [("arg", ct.c_uint), ("op", ct.c_int), ("a", ct.c_uint64), ("b", ct.c_uint64)]


def _check(rc: int) -> None:
    if rc != 0:
        raise RuntimeError("fixed worker unavailable")


def _limit(libc: ct.CDLL) -> None:
    signal.signal(signal.SIGALRM, signal.SIG_DFL)
    signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGALRM})
    # No dump for an intentional filter denial, including on hosts with a core handler.
    _check(libc.prctl(4, 0, 0, 0, 0))
    for key, ceiling in (
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_FSIZE, 0),
        (resource.RLIMIT_NPROC, 0),
        (resource.RLIMIT_CPU, 2),
        (resource.RLIMIT_AS, _LIMIT),
    ):
        soft, hard = resource.getrlimit(key)
        cap = min([ceiling] + [v for v in (soft, hard) if v != resource.RLIM_INFINITY])
        resource.setrlimit(key, (cap, cap))
        if resource.getrlimit(key) != (cap, cap):
            raise RuntimeError("limit unavailable")


def _apply(lib: ct.CDLL) -> None:
    lib.seccomp_init.argtypes = [ct.c_uint32]
    lib.seccomp_init.restype = ct.c_void_p
    lib.seccomp_attr_set.argtypes = [ct.c_void_p, ct.c_int, ct.c_uint32]
    lib.seccomp_rule_add_array.argtypes = [
        ct.c_void_p,
        ct.c_uint32,
        ct.c_int,
        ct.c_uint,
        ct.POINTER(_Match),
    ]
    lib.seccomp_syscall_resolve_name.argtypes = [ct.c_char_p]
    lib.seccomp_load.argtypes = [ct.c_void_p]
    ctx = lib.seccomp_init(_KILL)
    if not ctx:
        raise RuntimeError("filter unavailable")
    for attr in (_NNP, _TSYNC):
        _check(lib.seccomp_attr_set(ctx, attr, 1))

    def allow(operation: bytes, *pairs: tuple[int, int]):
        call = lib.seccomp_syscall_resolve_name(operation)
        if call < 0:
            raise RuntimeError("unknown system call")
        check = (_Match * len(pairs))(*(_Match(n, _EQUAL, v, 0) for n, v in pairs))
        _check(lib.seccomp_rule_add_array(ctx, _ALLOW, call, len(pairs), check))

    for op in (b"exit", b"exit_group", b"brk", b"munmap", b"clock_nanosleep", b"clock_gettime"):
        allow(op)
    allow(b"write", (0, 1))
    allow(
        b"mmap", (2, mmap.PROT_READ | mmap.PROT_WRITE), (3, mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
    )
    # Deliberately do not enter interpreter/library cleanup after activating the filter.
    signal.setitimer(signal.ITIMER_REAL, 0.25)
    _check(lib.seccomp_load(ctx))


def _run(key: bytes, libc: ct.CDLL) -> bytes:
    if key == b"B":
        values = []
        for item in (*TRADES, *PROBES):
            value = estimate(Version.FIXED, item)
            values.append(str(value.impact) if value.impact is not None else value.reason)
        return ",".join(values).encode("ascii")
    if key == b"D":
        return ",".join(str(second_pass(t)) for t in TRADES).encode("ascii")
    if key == b"M":
        # Request address space beyond the hard ceiling. Never touch the pages.
        ct.set_errno(0)
        result = libc.mmap(
            None,
            2 * _LIMIT,
            mmap.PROT_READ | mmap.PROT_WRITE,
            mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS,
            -1,
            0,
        )
        if result == ct.c_void_p(-1).value and ct.get_errno() == errno.ENOMEM:
            return b"memory"
    if key == b"T":
        time.sleep(1)
    if key == b"P":
        os.getpid()  # harmless, intentionally not in the allowlist
    return b"unexpected"


def enter() -> Never:
    try:
        if (
            sys.platform != "linux"
            or os.uname().machine != "x86_64"
            or ct.sizeof(ct.c_void_p) != 8
            or not all(stat.S_ISFIFO(os.fstat(fd).st_mode) for fd in (0, 1))
        ):
            os._exit(77)
        code = sys.stdin.buffer.read(2)
        if code not in (b"B", b"D", b"T", b"P", b"M"):
            os._exit(64)
        libc = ct.CDLL(None, use_errno=True)
        libc.mmap.argtypes = [ct.c_void_p, ct.c_size_t, ct.c_int, ct.c_int, ct.c_int, ct.c_long]
        libc.mmap.restype = ct.c_void_p
        kit = ct.CDLL(_LIB)
        _limit(libc)
        _apply(kit)
        if os.write(1, b"I1/") != 3:
            os._exit(70)
        body = _run(code, libc)
        if len(body) > 192 or os.write(1, body) != len(body):
            os._exit(70)
        os._exit(0)
    except BaseException:
        os._exit(77)


if __name__ == "__main__":
    enter()
