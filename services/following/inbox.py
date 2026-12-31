"""Versioned offline inbox. Only an explicit command advances the fictional clock."""

from typing import Literal

from pydantic import Field

from packages.contracts.pilot import (
    Count,
    PilotChannel,
    PilotCommand,
    PilotDelivery,
    PilotEvent,
    PilotFollow,
    PilotPreference,
    PilotTeamId,
    PreferenceAction,
    ReceiptAction,
    ReplayAction,
)
from packages.contracts.research import Strict
from services.following import fixtures as tape
from services.foundation.storage import Conflict

CHANNELS: tuple[PilotChannel, ...] = ("phone", "email")
TEAMS: tuple[PilotTeamId, ...] = ("B", "A", "C", "D", "main")
MAX_ATTEMPTS = 3
_TERMINAL = ("confirmed", "revoked", "expired", "superseded")


class Subscription(Strict):
    team: PilotTeamId
    channel: PilotChannel
    generation: Count = 0
    retained: bool = False

    def view(self) -> PilotPreference:
        choices: list[PreferenceAction] = [
            "unsubscribe" if self.generation else "subscribe",
            "forget" if self.retained else "retain",
        ]
        return PilotPreference(
            team=self.team,
            channel=self.channel,
            subscribed=bool(self.generation),
            retained=self.retained,
            actions=choices,
        )

    def allows(self, team: PilotTeamId, event: str, symbol: str) -> bool:
        if self.team != team or symbol != tape.SYMBOL:
            return False
        if event in ("risk", "exit"):
            return self.retained or bool(self.generation)
        return bool(self.generation) and event in (
            "plan",
            "order",
            "fill",
            "cancel",
            "expire",
            "correct",
        )


def defaults() -> list[Subscription]:
    return [Subscription(team=t, channel=c) for t in TEAMS for c in CHANNELS]


class Inbox(Strict):
    subscriptions: list[Subscription] = Field(default_factory=defaults)
    run: Count = 0
    phase: Literal["idle", "active", "cancelled", "expired", "corrected"] = "idle"
    # Freeze the original recipients. A new subscription never revives a superseded one.
    audience: dict[PilotChannel, int] = Field(default_factory=dict)
    timeline: list[PilotEvent] = Field(default_factory=list)
    restored: bool = False

    def targets(self) -> dict[PilotChannel, int]:
        return {
            p.channel: p.generation
            for p in self.subscriptions
            if p.allows("B", "order", tape.SYMBOL)
        }

    def current(self, channel: PilotChannel) -> bool:
        return channel in self.audience and self.targets().get(channel) == self.audience[channel]

    def controls(self) -> list[ReplayAction]:
        result: list[ReplayAction] = []
        if self.phase == "active":
            result.extend(["settle", "expire"])
        else:
            if self.targets():
                result.extend(["play", "start"])
            if self.phase in ("cancelled", "expired"):
                result.append("correct")
        if any(p.generation or p.retained for p in self.subscriptions):
            result.append("stop_all")
        return result

    def choices(self, item: PilotDelivery) -> list[ReceiptAction]:
        if (
            self.phase != "active"
            or not self.current(item.channel)
            or item.eventId != f"B{self.run}-O1"
            or item.version != 1
        ):
            return []
        if item.state == "queued":
            return ["accept", "confirm", "fail", "unknown"]
        if item.state == "accepted":
            return ["confirm", "fail", "unknown"]
        if item.state == "failed" and item.attempts < MAX_ATTEMPTS:
            return ["retry"]
        # Missing receipts are never retried on our own initiative.
        if item.state == "unknown":
            return ["confirm", "fail"]
        return []

    def order(self) -> PilotEvent | None:
        return next((event for event in self.timeline if event.kind == "order"), None)

    def invalidate(
        self, why: Literal["expired", "revoked", "superseded"], channel: PilotChannel | None = None
    ) -> None:
        for event in self.timeline:
            for item in event.deliveries:
                if item.state in _TERMINAL or (channel is not None and channel != item.channel):
                    continue
                item.state = why
                item.detail = {
                    "revoked": "关注已撤回，不再投递。",
                    "expired": "有效期结束，未证实的旧提醒只入历史。",
                    "superseded": "委托状态已更新，不再重发旧提醒。",
                }[why]

    def stop_all(self, *, restored: bool = False) -> None:
        for p in self.subscriptions:
            p.generation = 0
            p.retained = False
        self.invalidate("revoked")
        if restored:
            self.restored = True

    def change(self, command: PilotCommand) -> str:
        item = next(
            (
                p
                for p in self.subscriptions
                if p.team == command.team and p.channel == command.channel
            ),
            None,
        )
        action = command.action
        if item is None or action not in item.view().actions:
            raise Conflict("订阅已变化，请先刷新")
        if action == "subscribe":
            item.generation = command.revision + 1
            return "已订阅测试收件箱，从下轮模拟开始。"
        if action == "unsubscribe":
            item.generation = 0
            if item.team == "B":
                self.invalidate("revoked", item.channel)
            return "已取消关注。" + ("保留 TEST19 风险与退出提醒。" if item.retained else "")
        item.retained = action == "retain"
        return "已为 TEST19 单独保留风险与退出提醒。" if item.retained else "已取消单独保留。"

    def receipt(self, command: PilotCommand) -> str:
        order = self.order()
        if order is None:
            raise Conflict("请先运行模拟委托")
        item = next((x for x in order.deliveries if x.channel == command.channel), None)
        action = command.action
        if item is None or action not in self.choices(item):
            raise Conflict("当前渠道或事件已变化，无法按旧状态投递")
        if action == "retry":
            item.state = "queued"
            item.detail = "仅失败渠道重新排队，尚未送达。"
        else:
            if item.state == "queued":
                item.attempts += 1
            if action == "accept":
                item.state = "accepted"
                item.detail = "模拟服务商已受理，不能证明送达或已读。"
            elif action == "confirm":
                _confirm(item, (10 if item.channel == "phone" else 40) + 60 * (item.attempts - 1))
            elif action == "fail":
                item.state = "failed"
                item.detail = (
                    "本次明确失败，可以单独重试。"
                    if item.attempts < MAX_ATTEMPTS
                    else "连续三次失败，本轮不再重试。"
                )
            else:
                item.state = "unknown"
                item.detail = "回执缺失，须核实状态，禁止重复投递。"
        return item.detail

    def emit(
        self, event: PilotEvent, *, delivered_after: int | None, previous: PilotEvent | None = None
    ) -> None:
        # Previous means a correction, not a new operation. Require confirmed old recipients.
        if previous is not None and (event.kind != "correct" or event.original != previous.id):
            raise Conflict("更正未关联原消息")
        for channel in CHANNELS:
            if not self.current(channel) or any(d.channel == channel for d in event.deliveries):
                continue
            if previous is not None and not any(
                d.channel == channel and d.state == "confirmed" for d in previous.deliveries
            ):
                continue
            if event.kind == "correct" and previous is None:
                continue
            item = PilotDelivery(
                channel=channel,
                eventId=event.id,
                version=event.version,
                state="queued",
                attempts=0,
                confirmedAt=None,
                detail="测试收件箱已排队。",
                actions=[],
            )
            if delivered_after is not None:
                item.attempts = 1
                _confirm(item, delivered_after + (10 if channel == "phone" else 40))
            event.deliveries.append(item)

    def advance(self, command: PilotCommand) -> str:
        action = command.action
        if command.team is not None:
            return self.change(command)
        if command.channel is not None:
            return self.receipt(command)
        if action not in self.controls():
            raise Conflict("当前演练不允许这项操作，请先确认订阅和事件状态")
        if action == "stop_all":
            self.stop_all()
            return "已停用全部团队和主组合的测试渠道，保留历史。"
        if action in ("play", "start"):
            self.run += 1
            self.phase = "active"
            self.audience = self.targets()
            self.timeline = tape.opened(self.run)
            self.emit(self.timeline[0], delivered_after=-60)
            self.emit(self.timeline[1], delivered_after=0 if action == "play" else None)
            if action == "start":
                return "模拟委托已排队。预告回执不参与计时。"
        if action == "correct":
            previous = self.timeline[-1]
            update = tape.correction(previous)
            self.emit(update, delivered_after=tape.STOP + 60, previous=previous)
            self.timeline.append(update)
            self.phase = "corrected"
            return "已更新原事件，只向原先确认送达且仍关注的测试渠道更正。"
        expired = action == "expire"
        self.invalidate("expired" if expired else "superseded")
        final = tape.finished(self.run, expire=expired)
        if not expired:
            self.emit(final[-2], delivered_after=963)
        self.emit(final[-1], delivered_after=tape.STOP)
        self.timeline.extend(final)
        self.phase = "expired" if expired else "cancelled"
        return (
            "模拟委托已过期，旧消息不再投递。"
            if expired
            else "模拟成交 700 股，余下 700 股已撤销。"
        )

    def view(self) -> PilotFollow:
        timeline = [item.model_copy(deep=True) for item in self.timeline]
        elapsed: dict[PilotChannel, int] = {}
        for event in timeline:
            for delivery in event.deliveries:
                delivery.actions = self.choices(delivery)
                if (
                    event.kind == "order"
                    and delivery.eventId == event.id
                    and delivery.version == event.version
                    and delivery.state == "confirmed"
                    and delivery.confirmedAt
                ):
                    h, m, s = map(int, delivery.confirmedAt.split(":"))
                    elapsed[delivery.channel] = (h - 9) * 3600 + (m - 30) * 60 + s
        return PilotFollow(
            subscriptions=[x.view() for x in self.subscriptions],
            actions=self.controls(),
            phase=self.phase,
            run=self.run,
            strategy=tape.VERSION,
            symbol=tape.SYMBOL,
            shares=tape.SHARES,
            limitFen=tape.LIMIT,
            activeAt=tape.clock(0),
            stopAt=tape.clock(tape.STOP),
            basis="2025-12-30 上海时间，测试计划已封存。独立虚构委托，不来自失败策略。",
            risk="报价可能迟到、停牌、超价或过期。只核对候选卖一，不推算成交或收益。",
            firstConfirmedAt=tape.clock(min(elapsed.values())) if elapsed else None,
            timeline=timeline,
            delay=tape.offsets(elapsed.get("phone"), elapsed.get("email")) if timeline else [],
            externalSends=0,
            restored=self.restored,
        )


def _confirm(item: PilotDelivery, seconds: int) -> None:
    item.state = "confirmed"
    item.confirmedAt = tape.clock(seconds)
    item.detail = "测试收件箱确认送达，不能证明本人已读。"
