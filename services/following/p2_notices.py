"""Read-only phone and email previews for the fixed B-TEST exercise.

These are not transport payloads. No recipient, link, arbitrary subject, text,
user position, contact, amount, model output or account is accepted as input.
"""

from dataclasses import dataclass

from packages.contracts.pilot import PilotChannel, PilotDelivery, PilotEvent
from services.following import fixtures

# Never copy the event title, detail, or delivery detail to either channel.
_LABELS = {
    "plan": ("计划封存", "尚未委托，计划可能失效。"),
    "order": ("委托生效", "当时尚未成交，有效至 09:55。"),
    "fill": ("合并部分成交", "两次成交，仍有余量。"),
    "cancel": ("已撤销余量", "保留两笔模拟成交，旧操作提示失效。"),
    "expire": ("委托已过期", "模拟委托未成交，不再补发旧操作提醒。"),
    "correct": ("终止依据更正", "原记录 {parent} 补记有效期届满，成交不变。"),
}


@dataclass(frozen=True)
class Notice:
    subject: str
    body: str


def _frozen(run: int) -> dict[str, PilotEvent]:
    plan, order = fixtures.opened(run)
    _, merged, cancelled = fixtures.finished(run, expire=False)
    (expired,) = fixtures.finished(run, expire=True)
    # The first partial fill is retained in the local journal. Only the merged
    # update is a standalone preview. A correction must name its own parent.
    return {
        e.id: e
        for e in (
            plan,
            order,
            merged,
            cancelled,
            expired,
            fixtures.correction(cancelled),
            fixtures.correction(expired),
        )
    }


def _accepted(event: PilotEvent, channel: PilotChannel) -> PilotDelivery:
    deliveries = [d for d in event.deliveries if d.channel == channel]
    if len(deliveries) != 1:
        raise ValueError("缺少唯一的模拟渠道回执")
    (delivery,) = deliveries
    if (
        delivery.eventId != event.id
        or delivery.version != event.version
        or delivery.state != "confirmed"
        or not 1 <= delivery.attempts <= 3
        or delivery.confirmedAt is None
    ):
        raise ValueError("原事件、修订与确认回执不一致")
    offset = (10 if channel == "phone" else 40) + 60 * (delivery.attempts - 1)
    if event.kind != "order" and delivery.attempts != 1:
        raise ValueError("演练只允许重试原委托提醒")
    hour, minute, second = map(int, event.time.split(":"))
    sent = (hour - 9) * 3600 + (minute - 30) * 60 + second
    if delivery.confirmedAt != fixtures.clock(sent + offset):
        raise ValueError("确认时刻不属于演练")
    return delivery


def preview(
    event: PilotEvent, channel: PilotChannel, *, parent: PilotEvent | None = None, run: int = 1
) -> Notice:
    """Preview one confirmed historic synthetic event, never dispatch or retry it."""
    if channel not in ("phone", "email"):
        raise ValueError("只支持两种合成收件箱")
    if type(run) is not int or not 1 <= run < 2**53:
        raise ValueError("模拟轮次无效")
    expected = _frozen(run).get(event.id)
    if expected is None or event.model_copy(update={"deliveries": []}) != expected:
        raise ValueError("拒绝非演练事件或被改写的内容")
    receipt = _accepted(event, channel)
    if event.kind == "correct":
        if parent is None or parent.id != event.original:
            raise ValueError("更正必须关联原消息")
        preview(parent, channel, run=run)
    elif parent is not None:
        raise ValueError("只有更正需要原回执")
    headline, explanation = _LABELS[event.kind]
    if parent is not None:
        explanation = explanation.format(parent=parent.id)
    subject = f"观潮 · B 队模拟 · {headline}"
    when = f"{event.time}（上海）"
    # Do not inline instructions, links or untrusted text into either surface.
    if channel == "phone":
        body = f"测试 · {fixtures.VERSION} · {fixtures.SYMBOL}\n{when} {explanation}仅回顾。"
    else:
        body = (
            f"模拟通知 · B 队 · {fixtures.VERSION} · {fixtures.SYMBOL}\n"
            f"2025-12-30 {when} · {event.id} 第 {event.version} 版\n"
            f"{explanation}\n"
            "依据为已封存的虚构计划，原模拟有效期 09:30 至 09:55。\n"
            f"本条测试回执 {receipt.confirmedAt}，无法证明已读。"
            "报价可能迟到，回看不触发消息或交易。"
        )
    return Notice(subject, body)
