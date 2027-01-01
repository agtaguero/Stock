"""Share the conservative anonymous limit across installed-app checks in one CI job.

The runner coordinates both native steps and commands forwarded to the 22.04 guest.
The file contains at most two completion times on the runner's monotonic clock.
"""

import fcntl
import json
import os
import subprocess
import sys
import time
from collections.abc import Sequence
from pathlib import Path

SECOND = 1_000_000_000
WINDOW = 62 * SECOND
# TickFlow requests do not consume A股数据 API slots. Assume the maximum A 股
# requests in a step are simultaneous and timestamp them at the END of the step.
SLOTS = {
    "history": 1,
    "basis": 2,
    "both": 2,
    "group": 1,
    "home": 2,
    "first": 1,
    "factors": 2,  # Four MoneyTree files. Reserve an isolated minute before and after.
    "shift": 2,  # Reserve a full quiet window on either side of the two date-only requests.
    "table": 1,  # One primary quote. The dated table uses a separate service.
    "snapshot": 1,  # One primary quote. The stock snapshot uses a separate service.
    "minutes": 1,  # One daily request. The minute archive uses a separate service.
    "reference": 1,  # One primary quote. Two manual files are on a separate service.
    # Three calls internally paced 2+1. Keep the entire window clear before and after.
    "paired-basis": 2,
    "breadth": 1,
    "close": 2,
}


def command(target: str, mode: str) -> list[str]:
    if target not in {"noble", "jammy"} or mode not in SLOTS:
        raise ValueError("未知的安装环境或匿名查询")
    if target == "jammy":
        return ["bash", "tests/platform/jammy-check.sh", "quote" if mode == "basis" else mode]
    cases = {
        "home": ["watch-live.mjs"],
        "first": ["first-live.mjs", "SH"],
        "table": ["table-live.mjs", "SH"],
        "shift": ["shift-live.mjs", "noble"],
        "factors": ["shift-live.mjs", "noble", "factors"],
        "snapshot": ["snapshot-live.mjs", "SH"],
        "minutes": ["minute-live.mjs", "SH"],
        "reference": ["reference-live.mjs", "SH"],
        "paired-basis": ["long-live.mjs", "SH", "compare"],
        "group": ["group-live.mjs"],
        "breadth": ["breadth-live.mjs"],
        "close": ["closing-live.mjs", "SH"],
    }
    entry, *args = cases.get(mode, ["quote-live.mjs", "SH", mode])
    return [
        "xvfb-run",
        "-a",
        "-s",
        "-screen 0 1728x1080x24 -nolisten tcp",
        "node",
        "--no-warnings",
        "tests/platform/" + entry,
        *args,
    ]


def wait_ns(history: list[int], now: int, count: int) -> int:
    if (
        type(history) is not list
        or len(history) > 2
        or any(type(t) is not int or not 0 <= t <= now for t in history)
        or history != sorted(history)
        or type(count) is not int
        or count not in (1, 2)
    ):
        raise ValueError("匿名请求计数或运行器时钟异常")
    required = len(history) + count - 2
    return max(0, history[required - 1] + WINDOW - now) if required > 0 else 0


def run(root: Path, target: str, mode: str) -> int:
    args = command(target, mode)
    count = SLOTS[mode]
    path = root / "guanchao-quotes-window.json"
    with path.open("a+", encoding="ascii") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        stream.seek(0)
        raw = stream.read(129)
        if len(raw) > 128:
            raise ValueError("匿名计数文件过大")
        history = json.loads(raw) if raw else []
        while remaining := wait_ns(history, time.monotonic_ns(), count):
            print(f"同一任务的匿名额度尚需等待 {remaining / SECOND:.2f} 秒", flush=True)
            time.sleep(remaining / SECOND)
        # Record completion even if the one allowed attempt fails. An interrupted
        # coordinator leaves a non-list marker. No later step may assume zero use.
        stream.truncate(0)
        stream.write("null")
        stream.flush()
        result = subprocess.run(args, check=False)
        finished = time.monotonic_ns()
        stream.truncate(0)
        stream.write(json.dumps((history + [finished] * count)[-2:]))
        return result.returncode


def main(args: Sequence[str]) -> int:
    if (
        len(args) != 2
        or os.getenv("GITHUB_ACTIONS") != "true"
        or os.getenv("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.getenv("GITHUB_REPOSITORY") != "agtaguero/Stock"
        or os.getenv("GITHUB_EVENT_NAME") != "workflow_dispatch"
    ):
        raise SystemExit("只适用于手动触发的安装检查")
    root = Path(os.environ["RUNNER_TEMP"])
    if not root.is_absolute() or not root.is_dir():
        raise SystemExit("缺少运行器临时目录")
    return run(root, *args)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
