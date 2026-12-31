"""Replay three synthetic final responses across a month boundary and process loss.

Four separate copies of the same local library. The routes use prewritten bytes
only. The fixed synthetic cost covers the final turn only, never a real price.
"""

import argparse
import json
import multiprocessing
import os
from contextlib import ExitStack, closing
from pathlib import Path
from tempfile import TemporaryDirectory

from services.foundation.storage import Conflict, Store
from services.research import billing
from services.research.model_protocol import ProbeError
from services.research.p2_chat import normalize
from services.research.p2_stream import read_stream
from services.research.pilot_protocol import parse
from tests.performance import p2_chat as chat
from tests.performance import p2_subscription as plan

TARGET = Path(__file__).resolve().parents[2] / "docs/evidence/p2/recovery.json"
PRE = "2026-12-31T23:59:50.000+08:00"
SENT = "2026-12-31T23:59:55.000+08:00"
NEXT = "2027-01-01T00:00:05.000+08:00"
UNTIL = "2027-01-01T00:00:00.000+08:00"
COSTS = {"openai": (0, 0), "deepseek": (200, 120), "qwen": (200, 120)}
PHASES = ("reserved", "sent", "partial", "settled")
CAP = 15000
EXIT = 77


def _proof(provider: str, *, complete: bool) -> int | None:
    """No call to adopt, even for complete replies. No claim enters the returned report."""
    if provider == "openai":
        frames = plan.events()
        result = read_stream([plan.wire(frames if complete else frames[:-1])])
        if not complete and result.status != "interrupted":
            raise RuntimeError("不完整的套餐回执未按预期中断")
        return result.packet.tokens if result.packet else None
    if provider not in chat.PROVIDERS:
        raise ValueError("未登记的合成通道")
    events = chat.rows(provider)
    for chunk in events:
        chunk["created"] = 1798732795
    try:
        wire = normalize(provider, [chat.wire(events, done=complete)]).wire
    except ProbeError as exc:
        if complete or exc.code != "incomplete":
            raise
        return None
    return parse(provider, "verdict", wire).tokens


def _key(provider: str) -> str:
    return f"{provider}-verdict-1"


def _prepare(root: Path, crash: bool) -> None:
    with ExitStack() as life:
        for phase in PHASES:
            store = life.enter_context(closing(Store(root / phase, [])))
            for provider, (maximum, amount) in COSTS.items():
                key = _key(provider)
                with store.transaction() as db:
                    billing.reserve(
                        db,
                        key,
                        provider,
                        1,
                        PRE,
                        cap=CAP,
                        maximum=maximum,
                        valid_until=UNTIL,
                        paid=maximum > 0,
                    )
                if phase == "reserved":
                    continue
                with store.transaction() as db:
                    billing.mark_sent(db, key, SENT)
                if phase == "partial" and _proof(provider, complete=False) is not None:
                    raise RuntimeError("仅收到正文的请求被误记为完成")
                if phase == "settled":
                    if _proof(provider, complete=True) != 270:
                        raise RuntimeError("缺少完整用量证明")
                    with store.transaction() as db:
                        billing.settle(db, key, amount, SENT)
        if crash:
            os._exit(EXIT)


def _recover(folder: Path, phase: str) -> dict:
    with closing(Store(folder, [])) as store:
        with store.transaction() as db:
            if {c.request for c in billing.charges(db, 1)} != {_key(p) for p in COSTS}:
                raise RuntimeError("重开前后请求集合不符")
            before = billing.balance(db, NEXT[:7], CAP)
            billing.interrupt(db, 1, NEXT)
            billing.interrupt(db, 1, NEXT)
            after = billing.balance(db, NEXT[:7], CAP)
        blocked = duplicates = 0
        for provider, (_, amount) in COSTS.items():
            key = _key(provider)
            with store.transaction() as db:
                try:
                    billing.mark_sent(db, key, NEXT)
                except Conflict:
                    blocked += 1
                else:
                    raise RuntimeError("恢复后重复发送")
                if phase in ("partial", "settled"):
                    if _proof(provider, complete=True) != 270:
                        raise RuntimeError("无法核对迟到的用量")
                    if billing.settle(db, key, amount, NEXT) != (phase == "partial"):
                        raise RuntimeError("费用没有按请求去重")
                    if not billing.settle(db, key, amount, NEXT):
                        duplicates += 1
    with closing(Store(folder, [])) as reopened, reopened.engine.connect() as db:
        dec = billing.balance(db, PRE[:7], CAP)
        jan = billing.balance(db, NEXT[:7], CAP)
        return {
            "atOpen": {"reserved": before.reservedFen, "sent": before.sentFen},
            "awaitingReconciliation": {"requests": after.unresolved, "held": after.unknownFen},
            "states": {c.job: c.stage for c in billing.charges(db, 1)},
            "decemberSettled": dec.settledFen,
            "januarySettled": jan.settledFen,
            "januaryHeld": jan.unknownFen,
            "januaryAvailable": jan.remainingFen,
            "pending": jan.unresolved,
            "resendRejected": blocked,
            "duplicateReceiptsIgnored": duplicates,
        }


def run(folder: Path, crash: bool) -> dict:
    if crash:
        child = multiprocessing.get_context("spawn").Process(target=_prepare, args=(folder, True))
        child.start()
        child.join(45)
        if child.is_alive():
            child.terminate()
            child.join(5)
        if child.exitcode != EXIT:
            raise RuntimeError("重启位置错误")
    else:
        _prepare(folder, False)
    return {phase: _recover(folder / phase, phase) for phase in PHASES}


def render() -> str:
    with TemporaryDirectory() as one, TemporaryDirectory() as two:
        normal = run(Path(one), False)
        interrupted = run(Path(two), True)
    if normal != interrupted:
        raise ValueError("进程退出后模拟占用不一致")
    return (
        json.dumps(
            dict(
                syntheticFinalTurns=normal,
                sameAsCleanReopen=True,
                chatCases=chat.report(),
                externalRequests=0,
                realSpentFen=0,
                localFallback=False,
                orders=0,
            ),
            ensure_ascii=False,
            sort_keys=True,
            indent=2,
            allow_nan=False,
        )
        + "\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    text = render()
    if TARGET.is_symlink():
        raise ValueError("不能写入链接")
    if args.write:
        TARGET.write_text(text, encoding="utf-8")
    elif TARGET.read_bytes() != text.encode():
        raise ValueError("回执与归档不符")
    print(json.dumps(json.loads(text)["syntheticFinalTurns"], indent=2))
