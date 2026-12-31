"""Replay twenty synthetic days, two independent paper orders and a closed notification queue."""

import argparse
import json
import multiprocessing
import os
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_queue import CHANNELS, Message, Queue
from services.research.p2_committee import SESSIONS, STAGES, clock
from services.research.p2_sessions import Month
from services.simulation.p2_month import DAYS, ORDERS, STEPS, Ledger, instant
from tests.performance.p2_dispatch import deliver, finish
from tests.performance.p2_month import TARGET as RESEARCH

TARGET = RESEARCH.with_name("journey.json")
EXIT = 76


def _lose_partial(folder: Path) -> None:
    with Ledger(folder) as book, Queue(folder) as queue:
        point = book.step(10, "print", queue)["accounts"][0]
        if (point["filled"], point["frozenShares"], point["cashFen"]) != (400, 600, 9418776):
            raise RuntimeError("中断时未见预期的部分成交")
        os._exit(EXIT)


def _checkpoint(folder: Path, day: int, stage: str, fault: bool) -> None:
    crash = fault and (day, stage) == (10, "print")
    if crash:
        child = multiprocessing.get_context("spawn").Process(target=_lose_partial, args=(folder,))
        child.start()
        child.join(25)
        if child.is_alive():
            child.terminate()
            child.join(10)
        if child.exitcode != EXIT:
            raise RuntimeError("部分成交没有按预设中断")
    with Ledger(folder) as book, Queue(folder) as queue:
        queue.sync(instant(day, stage))
        expected = STEPS.index((day, stage)) + 1
        if book.progress != expected - 1 + int(crash):
            raise RuntimeError("重开时的记账进度不符")
        status = book.step(day, stage, queue)
        if fault and status != book.step(day, stage, queue):
            raise RuntimeError("重复结算改变了回执")
        if book.progress != expected:
            raise RuntimeError("结算序号不符")


def run(folder: Path, fault: bool) -> dict:
    if DAYS != SESSIONS:
        raise ValueError("两条演练路径的日期不一致")
    with Month(folder) as month:
        for day in range(1, len(DAYS) + 1):
            when = clock(day, "open")
            if day == 1:
                with Queue(folder) as queue:
                    for channel in CHANNELS:
                        queue.follow(channel, True, when - timedelta(minutes=1))
            month.step(day, "open", when + timedelta(minutes=12 if day == 7 else 0))
            if day in ORDERS:
                order = ORDERS[day]
                deliver(folder, order, crash=fault)
                _checkpoint(folder, day, "print", fault)
                _checkpoint(folder, day, "release", fault)
                finish(folder, order)
            _checkpoint(folder, day, "mark", fault)
            for stage in STAGES[1:]:
                month.step(day, stage, clock(day, stage))
        research = month.summary()
    if research != json.loads(RESEARCH.read_bytes())["month"] or research["orders"] != 0:
        raise ValueError("独立模拟成交改变了封存的研究档案")
    with Queue(folder) as q, Ledger(folder) as book:
        return {
            "basis": "SIM-RULES / M1",
            "committeeUnchanged": True,
            "committee": {key: value for key, value in research.items() if key != "tasks"},
            "paper": book.report(),
            "notifications": {m.value: q.history(m) for m in Message},
            "pending": [
                {"message": p.message.value, "channel": p.channel, "number": p.attempt}
                for p in q.pending()
            ],
            "realSends": 0,
            "liveOrders": 0,
            "personalNetFen": None,
        }


def exercise() -> dict:
    with TemporaryDirectory() as one, TemporaryDirectory() as two:
        control = run(Path(one), False)
        recovery = run(Path(two), True)
    if control != recovery:
        raise ValueError("重启改变了演练结果")
    return dict(control, recovered=["M9.phone", "M10.partial"], sameAsControl=True)


def render() -> str:
    return (
        json.dumps(exercise(), sort_keys=True, indent=2, allow_nan=False, ensure_ascii=False) + "\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    text = render()
    if TARGET.is_symlink():
        raise ValueError("不能写入链接")
    if parser.parse_args().write:
        TARGET.write_text(text, encoding="utf-8")
    elif TARGET.read_bytes() != text.encode():
        raise ValueError("月度汇总与归档不一致")
    data = json.loads(text)
    print("两条演练路径相同，研究与模拟账户分开。")
    for row in data["paper"][-1]["accounts"]:
        print(row["minutes"], "分钟，期末净值", row["navFen"], "分")
