"""Recompute the synthetic permission table. No documents, provider client or account."""

import argparse
import json
from dataclasses import asdict
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from services.market.instruments import SHANGHAI
from services.research.p2_rights import Action, Attempt, Item, Rights, Selection, Source

OUTPUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/rights.json"
_LOCAL = (Action.VIEW, Action.CALCULATE, Action.CACHE, Action.SAVE, Action.EXPORT, Action.ADOPT)
_CLOUD = (Action.SEND, Action.AGAIN, Action.SUMMARY)


def at(sec=0):
    return datetime(2026, 12, 29, 10, tzinfo=SHANGHAI) + timedelta(seconds=sec)


def enable(q: Rights):
    for s in Source:
        q.activate(s, at(), at(10 if s == Source.COST else 20))


def matrix(path: Path) -> dict:
    with Rights(path) as q:
        enable(q)

        def evaluate(s: Selection) -> bool:
            ticket = q.prepare(s, at())
            return bool(ticket and q.commit(ticket, at()))

        result = {}
        for item in Item:
            result[item.value] = {
                "local": {a.value: evaluate(Selection(item, a)) for a in _LOCAL},
                **{
                    p: {a.value: evaluate(Selection(item, a, p)) for a in _CLOUD}
                    for p in ("openai", "deepseek", "qwen")
                },
            }
        return dict(cases=result, counts=asdict(q.report(at())))


def sequence(path: Path) -> dict:
    states = {}
    clone = path / "restored"
    clone.mkdir()

    def reserve(q: Rights, s: Selection) -> Attempt:
        ticket = q.prepare(s, at())
        if not ticket:
            raise RuntimeError("测试权限失效时间早于预期")
        return ticket

    with Rights(path) as q:
        enable(q)
        for i in (Item.RECHECK, Item.METRICS):
            if not q.commit(reserve(q, Selection(i, Action.CACHE)), at()):
                raise RuntimeError("测试引用未保存")
        linked = [
            reserve(q, Selection(Item.RECHECK, Action.AGAIN, p))
            for p in ("openai", "deepseek", "qwen")
        ]
        standalone = reserve(q, Selection(Item.METRICS, Action.EXPORT))
        states["before"] = asdict(q.report(at(1)))
        q.restore(clone)

    with Rights(path) as q:
        states["expired"] = asdict(q.report(at(10)))
        if any(q.commit(r, at(10)) for r in linked) or not q.commit(standalone, at(10)):
            raise RuntimeError("到期范围不匹配")
        q.revoke(Source.STUDY, at(11))
        states["revoked"] = asdict(q.report(at(11)))
    with Rights(clone) as q:
        states["restored"] = asdict(q.report(at(1)))
        if any(q.commit(r, at(1)) for r in [*linked, standalone]):
            raise RuntimeError("演练副本沿用旧权限")
    return states


def report() -> dict:
    with TemporaryDirectory() as main, TemporaryDirectory() as second:
        return dict(version="M11-AI04/1", **matrix(Path(main)), lifecycle=sequence(Path(second)))


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    out = json.dumps(report(), ensure_ascii=False, indent=2) + "\n"
    if parser.parse_args().write:
        OUTPUT.write_text(out, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != out:
        raise SystemExit("固定用途检查与存档不一致")
    print("M11-AI04/1", json.loads(out)["counts"])


if __name__ == "__main__":
    run()
