"""Run nine synthetic B-team subscription histories through the real local journal."""

import argparse
import json
import tempfile
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from packages.contracts.pilot import (
    PilotChannel,
    PilotCommand,
    PilotEvent,
    PilotFollow,
    PilotStatus,
)
from services.following.inbox import CHANNELS
from services.following.journal import Pilot
from services.following.p2_notices import preview
from services.foundation.backup import backup, restore
from services.foundation.storage import Conflict, Store
from tests.performance.offline_page import with_data

SCENARIOS = {
    "both": ("两路均确认", "手机先确认原委托，邮件晚 30 秒。后续成交和撤单不会重置延迟起点。"),
    "emailOnly": (
        "只订阅邮件",
        "仅有邮件回执。比两路均确认晚 30 秒起算，等待一分钟后首条合格报价也变了。",
    ),
    "retry": (
        "只重试邮件",
        "手机一次成功。邮件首次明确失败，只重试邮件。已确认的手机提醒不会再次入队。",
    ),
    "unknown": ("送达未证实", "手机回执缺失，邮件只获模拟服务商受理。两者都无法证明送达或已读。"),
    "expired": (
        "原委托已过期",
        "两路原提醒均未确认，计划到期后只展示过期结果。不能用终态回执补算起点。",
    ),
    "revoked": (
        "撤权与失败上限",
        "手机三次明确失败，不再重试。邮件在投递前取消关注，重新关注也不能激活旧提醒。",
    ),
    "corrected": (
        "只向手机更正",
        "两路均收到原撤单。邮件随后撤权，更正仅进入手机演练，成交记录与计时起点不变。",
    ),
    "offline": (
        "重开先看终态",
        "模拟断线时关闭资料库。重新打开后先同步最终撤单结果，跳过已失效的原操作提示。",
    ),
    "restored": (
        "恢复副本已停发",
        "从备份恢复后，所有测试订阅与单独保留的风险提醒都关闭。副本拒绝原资料库的待办。",
    ),
}
LABELS = {
    "confirmed": "已确认",
    "failed": "明确失败",
    "accepted": "服务商受理",
    "unknown": "结果未知",
    "expired": "已过期",
    "revoked": "已撤权",
    "superseded": "已取代",
}
ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "docs/evidence/p2"
TEMPLATE = Path(__file__).with_name("p2-notices.html")


def check(valid: bool) -> None:
    if not valid:
        raise ValueError("通知演练的订阅、回执或终态不一致")


def _check_limits(status: PilotStatus) -> None:
    cloud = status.research.cloud
    check(
        not (
            status.follow.externalSends
            or status.research.study.orderCount
            or cloud.externalRequests
            or cloud.localFallback
            or cloud.requests
        )
    )


def _intent(pilot: Pilot, action: str, channel: PilotChannel | None = None) -> PilotCommand:
    fields = {}
    if channel:
        fields["channel"] = channel
    if action in ("subscribe", "unsubscribe", "retain"):
        fields["team"] = "B"
    return PilotCommand.model_validate(
        dict(
            operation=str(uuid4()),
            database=pilot.store.identity,
            scope=pilot.scope,
            revision=pilot.read().revision,
            action=action,
            **fields,
        )
    )


def _step(pilot: Pilot, action: str, channel: PilotChannel | None = None) -> PilotStatus:
    command = _intent(pilot, action, channel)
    result = pilot.apply(command)
    # Exercise actual SQLite idempotence, including duplicates after settlement.
    repeated = pilot.apply(command)
    check(result.revision == command.revision + 1 == repeated.revision)
    check(result.follow == repeated.follow)
    _check_limits(result)
    return result


def _denied(pilot: Pilot, command: PilotCommand) -> None:
    before = pilot.read()
    try:
        pilot.apply(command)
    except Conflict:
        check(pilot.read() == before)
        return
    raise ValueError("旧操作或非法重试通过")


def _exercise(case: str, path: Path) -> PilotFollow:
    original = path / "origin"
    with closing(Store(original, [])) as store:
        pilot = Pilot(store)
        if case != "emailOnly":
            _step(pilot, "subscribe", "phone")
        _step(pilot, "subscribe", "email")
        if case == "restored":
            _step(pilot, "retain", "phone")
        _step(pilot, "start")
        if case in ("both", "corrected", "retry"):
            _step(pilot, "confirm", "phone")
        if case in ("both", "corrected", "emailOnly"):
            _step(pilot, "confirm", "email")
        if case in ("both", "corrected"):
            settled = _step(pilot, "settle").follow
            if case == "corrected":
                _step(pilot, "unsubscribe", "email")
                update = _step(pilot, "correct").follow
                check(update.delay == settled.delay)
                check([d.channel for d in update.timeline[-1].deliveries] == ["phone"])
        elif case == "retry":
            _step(pilot, "fail", "email")
            _step(pilot, "retry", "email")
            _step(pilot, "confirm", "email")
            _denied(pilot, _intent(pilot, "retry", "phone"))
        elif case == "unknown":
            _step(pilot, "unknown", "phone")
            _step(pilot, "accept", "email")
            for channel in CHANNELS:
                _denied(pilot, _intent(pilot, "retry", channel))
        elif case == "expired":
            _step(pilot, "unknown", "phone")
            _step(pilot, "expire")
            for channel in CHANNELS:
                _denied(pilot, _intent(pilot, "confirm", channel))
        elif case == "revoked":
            _step(pilot, "unsubscribe", "email")
            _step(pilot, "subscribe", "email")
            _denied(pilot, _intent(pilot, "confirm", "email"))
            for attempt in range(3):
                if attempt:
                    _step(pilot, "retry", "phone")
                _step(pilot, "fail", "phone")
            _denied(pilot, _intent(pilot, "retry", "phone"))
        if case not in ("offline", "restored"):
            return pilot.read().follow
        _step(pilot, "unknown", "phone")
        pending = _intent(pilot, "confirm", "email")
        last = pilot.read()
        if case == "restored":
            backup(original, path / "backup")

    if case == "offline":
        with closing(Store(original, [])) as reopened:
            pilot = Pilot(reopened)
            check(pilot.read() == last)
            current = _step(pilot, "settle")
            _denied(pilot, pending)
            _denied(pilot, _intent(pilot, "retry", "phone"))
            return current.follow
    restore(path / "backup", path / "copy")
    with closing(Store(path / "copy", [])) as copied:
        pilot = Pilot(copied)
        check(pilot.scope != pending.scope)
        _denied(pilot, pending.model_copy(update={"revision": pilot.read().revision}))
        state = pilot.read()
        _check_limits(state)
        check(
            state.follow.restored
            and not any(x.subscribed or x.retained for x in state.follow.subscriptions)
        )
        return state.follow


def _summary(follow: PilotFollow) -> str:
    last = follow.timeline[-1]
    if last.kind in ("cancel", "correct"):
        check(
            (last.filledShares, last.cancelledShares, last.remainingShares, last.averageFen)
            == (700, 700, 0, 2044)
        )
        return "模拟成交 700 股，均价 20.44 元，另 700 股已撤销。"
    if last.kind == "expire":
        check(
            (last.filledShares, last.cancelledShares, last.remainingShares, last.averageFen)
            == (0, 1400, 0, None)
        )
        return "模拟委托到期，未成交的 1,400 股全部失效。"
    check(last.kind == "order" and last.remainingShares == 1400 and last.filledShares == 0)
    if follow.restored:
        return "已保留委托记录，副本停止投递，无后续成交记录。"
    return "当前停在委托生效时，模拟申报 1,400 股，尚未成交。"


def _confirmed(event: PilotEvent, channel: PilotChannel) -> bool:
    return any(x.channel == channel and x.state == "confirmed" for x in event.deliveries)


def _route(case: str, follow: PilotFollow, channel: PilotChannel) -> dict:
    order = follow.timeline[1]
    check(order.kind == "order")
    receipt = next((r for r in order.deliveries if r.channel == channel), None)
    trace = []
    template = None
    if receipt is None:
        check(case == "emailOnly" and channel == "phone")
        trace.append("订阅关闭，未进入本轮。")
        label = "未订阅"
    else:
        label = "已停发" if follow.restored else LABELS[receipt.state]
        if receipt.attempts == 2:
            trace.append("首次明确失败，仅本渠道重新排队。")
        if follow.restored:
            trace += ["备份保留原历史。", "恢复副本停发，原待办未执行。"]
        elif case == "offline":
            trace += ["断线前未确认送达。", "重开后旧委托提醒已被取代。"]
        elif receipt.confirmedAt:
            trace.append(f"原委托提醒于 {receipt.confirmedAt} 确认。")
        elif label == "已撤权":
            trace += ["已取消本轮投递。", "重新关注只对新演练生效。"]
        elif label == "明确失败":
            trace.append("三次明确失败，本轮停止。")
        elif label == "已过期":
            trace.append("原提醒未证实送达，到期后停止。")
        elif label == "服务商受理":
            trace.append("模拟服务商仅受理，仍待确认。")
        else:
            check(label == "结果未知")
            trace.append("回执未明，不能重复投递。")
        eligible = next(
            s.subscribed for s in follow.subscriptions if s.team == "B" and s.channel == channel
        )
        if not eligible:
            if not follow.restored:
                trace.append("已收到撤单，随后撤权，未发送更正。")
        else:
            # Exclude the earlier plan receipt. An original order and its later
            # updates are separate messages, with different confirmation times.
            candidates = [e for e in follow.timeline[1:] if _confirmed(e, channel)]
            if candidates:
                event = candidates[-1]
                parent = follow.timeline[-2] if event.kind == "correct" else None
                template = preview(event, channel, parent=parent)
                if event.kind != "order":
                    trace.append(
                        {
                            "correct": "原撤单已确认，后续收到更正。",
                            "cancel": "合并两笔成交，收到撤销余量的更新。",
                            "expire": "只收到终止结果。",
                        }[event.kind]
                    )
    return {
        "state": label,
        "attempts": receipt.attempts if receipt else 0,
        "confirmedAt": receipt.confirmedAt if receipt else None,
        "subject": template.subject if template else None,
        "body": template.body if template else None,
        "trace": trace,
    }


def exercise() -> dict:
    results = []
    with tempfile.TemporaryDirectory(prefix="guanchao-notices-") as tmp:
        for case, (title, note) in SCENARIOS.items():
            state = _exercise(case, Path(tmp) / case)
            routes = {channel: _route(case, state, channel) for channel in CHANNELS}
            times = [r["confirmedAt"] for r in routes.values() if r["confirmedAt"]]
            check(state.firstConfirmedAt == min(times, default=None))
            check(len(state.delay) == 5 and state.externalSends == 0)
            results.append(
                dict(
                    id=case,
                    title=title,
                    note=note,
                    first=state.firstConfirmedAt,
                    **routes,
                    delay=[r.model_dump() for r in state.delay],
                    summary=_summary(state),
                )
            )
    return {"externalSends": 0, "spentFen": 0, "orders": 0, "cases": results}


def render() -> dict[str, str]:
    doc = exercise()
    return {
        "notices.json": json.dumps(doc, ensure_ascii=False, indent=2) + "\n",
        "notices.html": with_data(TEMPLATE, "__NOTICES__", doc),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    for filename, body in render().items():
        path = TARGET / filename
        if path.is_symlink() or path.resolve().parent != TARGET:
            raise ValueError("只允许在验收目录写入指定文件")
        if args.write:
            path.write_text(body, encoding="utf-8")
        elif path.read_bytes() != body.encode("utf-8"):
            raise ValueError("验收页与模拟回执不同")
        print(filename, len(body.encode("utf-8")))
