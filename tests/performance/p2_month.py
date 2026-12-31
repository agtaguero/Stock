"""Two paths through one fixed month. Exercise a lost reply in a real subprocess."""

import json
import multiprocessing
import os
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from services.research.p2_committee import SESSIONS, STAGES, clock
from services.research.p2_sessions import Month

TARGET = Path(__file__).resolve().parents[2] / "docs/evidence/p2/month.json"
_LOST = 73


def _lose_after_commit(folder: Path) -> None:
    with Month(folder) as month:
        if month.step(6, "review", clock(6, "review")) != 28:
            raise RuntimeError("意外的进度")
        os._exit(_LOST)


def run(folder: Path, interrupt: bool) -> dict:
    lost = False
    for day in range(1, len(SESSIONS) + 1):
        for stage in STAGES:
            when = clock(day, stage)
            if day == 7 and stage == "open":
                when += timedelta(minutes=12)
            if interrupt and (day, stage) == (6, "review"):
                child = multiprocessing.get_context("spawn").Process(
                    target=_lose_after_commit, args=(folder,)
                )
                child.start()
                child.join(25)
                if child.is_alive():
                    child.terminate()
                    child.join(10)
                if child.exitcode != _LOST:
                    raise RuntimeError("进程未在预期的回执窗口退出")
                lost = True
            with Month(folder) as ledger:
                if interrupt and (day, stage) == (6, "review") and ledger.progress != 28:
                    raise RuntimeError("已提交的缺席回执丢失")
                ordinal = ledger.step(day, stage, when)
                if interrupt and (
                    ordinal != ledger.step(day, stage, when) or ordinal != ledger.progress
                ):
                    raise RuntimeError("同一操作被重复执行")
    if lost != interrupt:
        raise RuntimeError("中断位置错误")
    with Month(folder) as ledger:
        return ledger.summary()


def exercise() -> dict:
    with TemporaryDirectory() as one, TemporaryDirectory() as two:
        normal = run(Path(one), False)
        interrupted = run(Path(two), True)
    if normal != interrupted:
        raise ValueError("运行中断改变了本月的研究结果")
    return {"month": normal, "lostResponseStep": 28, "sameAsControl": True}


def render() -> str:
    return (
        json.dumps(exercise(), ensure_ascii=False, allow_nan=False, indent=2, sort_keys=True) + "\n"
    )


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    data = render()
    if TARGET.is_symlink():
        raise ValueError("汇总文件不能指向其他文件")
    if args.write:
        TARGET.write_text(data, encoding="utf-8")
    elif TARGET.read_bytes() != data.encode():
        raise ValueError("归档内容与演练不一致")
    print(data, end="")
