"""An OS lock scopes one service to one data directory, independent of port."""

import os
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def directory_lock(root: Path):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root / "instance.lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise RuntimeError("该目录已有后台运行，请使用不同的数据目录") from exc
        yield
