"""Replay B-WATCH with isolated permissions. The desktop reads a synthetic summary only."""

import argparse
import json
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.inbox import Subscription
from services.following.p2_queue import CHANNELS, Channel, Watch, WatchQueue
from services.foundation.rehearsal import second
from services.market.instruments import SHANGHAI

TARGET = Path(__file__).resolve().parents[2] / "docs/evidence/p2/watch.json"
SETTINGS = {
    "off": (False, False),
    "team": (True, False),
    "retained": (False, True),
    "both": (True, True),
}
CASES = ("normal", "unsubscribe", "offline", "restore")


def at(offset: int) -> datetime:
    return Watch.RISK.start + timedelta(seconds=offset)


def _view(q: WatchQueue, m: Watch, channel: Channel) -> dict:
    values = [v for v in q.history(m) if v["channel"] == channel]
    if len(values) > 1:
        raise RuntimeError("本例不应重试")
    if not values:
        return {"state": "inactive", "confirmed": None}
    row = values[0]
    if row["state"] == "confirmed":
        if (
            row["number"] != 1
            or row["observed"] != row["received"]
            or row["received"] >= second(m.end)
        ):
            raise RuntimeError("演练确认超出有效期")
        return {
            "state": "confirmed",
            "confirmed": datetime.fromtimestamp(row["received"], SHANGHAI).strftime("%H:%M:%S"),
        }
    if not row["blocked"] or row["number"] is not None:
        raise RuntimeError("意外的在途记录")
    return {"state": row["blocked"], "confirmed": None}


def _confirm(q: WatchQueue, m: Watch, when: datetime) -> None:
    if q.publish(m, when):
        raise RuntimeError("重复公布产生新消息")
    tickets = [q.handoff(m, c, when) for c in CHANNELS]
    for ch, ticket in zip(CHANNELS, tickets, strict=True):
        if q.handoff(m, ch, when):
            raise RuntimeError("重复交接")
        if ticket is not None:
            if not q.record(ticket, "accepted", when):
                raise RuntimeError("缺少受理记录")
    for n, ticket in enumerate(tickets):
        if ticket is None:
            continue
        received = when + timedelta(seconds=10 + 30 * n)
        if not q.record(ticket, "confirmed", received, delivered=received):
            raise RuntimeError("缺少确认记录")
        if q.record(ticket, "confirmed", received, delivered=received):
            raise RuntimeError("重复确认")


def run(phone: str, email: str, case: str) -> dict:
    if case not in CASES:
        raise ValueError("只复核固定情景")
    settings = dict(zip(CHANNELS, (SETTINGS[phone], SETTINGS[email]), strict=True))
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        copy = root / "copy"
        with WatchQueue(root) as q:
            for ch, (team, retained) in settings.items():
                q.configure(ch, at(-60), team=team, retained=retained)
            if not q.publish(Watch.RISK, at(0)):
                raise RuntimeError("缺少风险事件")
            if case == "unsubscribe":
                for ch, (_, retained) in settings.items():
                    q.configure(ch, at(1), team=False, retained=retained)
            if case == "restore":
                copy.mkdir()
                q.restore(copy)
            if case == "offline":
                q.sync(at(330))
        # Simulate the transport reopening in a new connection. The restored
        # copy must be cold before any queued message can be processed.
        with WatchQueue(copy if case == "restore" else root) as q:
            if case != "offline":
                _confirm(q, Watch.RISK, at(2))
            here = at(330) if case == "offline" else Watch.EXIT.start
            if not q.publish(Watch.EXIT, here):
                raise RuntimeError("缺少退出事件")
            if case == "offline" and any(q.handoff(Watch.RISK, ch, here) for ch in CHANNELS):
                raise RuntimeError("离线恢复重发了过期风险消息")
            _confirm(q, Watch.EXIT, here)
            if q.pending():
                raise RuntimeError("演练终态仍有未知回执")
            result = {}
            for ch, (team, retained) in settings.items():
                if case == "restore":
                    team = retained = False
                elif case == "unsubscribe":
                    team = False
                sub = Subscription(team="B", channel=ch, generation=int(team), retained=retained)
                risk = _view(q, Watch.RISK, ch)
                end = _view(q, Watch.EXIT, ch)
                if sub.allows("B", "exit", "TEST19") != (end["state"] == "confirmed"):
                    raise RuntimeError("原有订阅与退出权限不一致")
                if (sub.allows("B", "risk", "TEST19") and case != "offline") != (
                    risk["state"] == "confirmed"
                ):
                    raise RuntimeError("原有订阅与风险权限不一致")
                result[ch] = {
                    "risk": risk,
                    "exit": end,
                    "orderAllowed": sub.allows("B", "order", "TEST19"),
                }
            return result


def render() -> str:
    report = {
        "basis": "B-WATCH / 1.0",
        "symbol": "TEST19",
        "externalSends": 0,
        "orders": 0,
        "cases": {name: {key: run(key, key, name) for key in SETTINGS} for name in CASES},
    }
    return json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    raw = render().encode()
    if TARGET.is_symlink():
        raise ValueError("不能使用链接文件")
    if args.write:
        TARGET.write_bytes(raw)
    elif TARGET.read_bytes() != raw:
        raise ValueError("保留范围演练与存档不一致")
    print("已分别核对 4 种权限与 4 条路径，手机和邮件均无实际外发。")
