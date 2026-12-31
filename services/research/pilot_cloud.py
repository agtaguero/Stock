"""A closed rehearsal of three independent cloud protocols, never an inference client."""

import json
from dataclasses import dataclass, field, replace
from hashlib import sha256
from typing import get_args

from packages.contracts.pilot_research import CloudProvider, CloudScenario
from services.quant.pilot_study import WINDOWS, Return, replicate, require_fixture
from services.research.model_protocol import MAX_BYTES, ProbeError
from services.research.pilot_protocol import (
    MODELS,
    TOOL,
    Packet,
    Stage,
    fixture,
    parse,
    request,
    verify_tool,
    verify_verdict,
)
from services.research.policy import Material, Quota, permitted

FIELDS = frozenset({"sample", "unit", "grossBp", "costBp", "benchmarkBp", "netBp"})
CLAIMS = frozenset({"sample", "unit", "netBp", "excessBp", "verdict"})
SYNTHETIC = Material(FIELDS | CLAIMS, frozenset({"send", "calculate", "followup", "adopt"}))


@dataclass(frozen=True, slots=True)
class Grant:
    provider: CloudProvider
    model: str
    revision: int = 1
    credential: bool = True
    research: bool = True
    tools: frozenset[str] = frozenset({TOOL})
    materials: tuple[Material, ...] = (SYNTHETIC,)
    short: Quota = Quota(8, 3, 1)
    weekly: Quota = Quota(12, 8, 1)

    @property
    def allowance(self) -> int:
        for window in (self.short, self.weekly):
            if any(type(n) is not int for n in (window.remaining, window.personal, window.pending)):
                return 0
        return min(self.short.usable, self.weekly.usable)


@dataclass(slots=True)
class Ticket:
    body: str = field(repr=False)
    sent: bool = False
    receipt_id: bytes | None = field(default=None, repr=False)
    packet_id: bytes | None = field(default=None, repr=False)
    tokens: int = 0


class Blocked(ValueError):
    """No dispatch, tool return or adoption after a failed recheck."""


def _packet_id(packet: Packet) -> bytes:
    """Bind the validated copy without retaining free text in the ticket."""
    try:
        encoded = json.dumps(
            [packet.tokens, packet.payload], ensure_ascii=True, sort_keys=True, allow_nan=False
        )
    except (TypeError, ValueError, RecursionError):
        raise Blocked("回执字段无效。") from None
    return sha256(encoded.encode("ascii")).digest()


class Rehearsal:
    """The operation key is the stage within this one pinned two-turn session."""

    def __init__(self, grant: Grant):
        self.grant = grant
        self.original = grant
        self.stopped = False
        self.conflict = False
        self._invalidated = False
        self.adopted = False
        self.tickets: dict[Stage, Ticket] = {}
        self.steps: list[dict[str, str]] = []
        self.result: Return | None = None
        self.tools = 0
        self.duplicates = 0

    def note(self, phase: str, message: str) -> None:
        self.steps.append(dict(phase=phase, message=message))

    def check(self, stage: Stage) -> None:
        if stage not in ("tool", "verdict"):
            raise Blocked("未知的调用阶段。")
        current = self.grant
        if self.stopped:
            raise Blocked("计划已停止，迟到的回执只核对用量。")
        if self.conflict:
            raise Blocked("同一申请的两份回执冲突，暂停后续操作。")
        if self._invalidated:
            raise Blocked("本轮的许可或资料已失效，请重新核对。")
        try:
            self._scope(current, stage)
        except Blocked:
            self._invalidated = True
            self.result = None
            self.tickets = {s: t for s, t in self.tickets.items() if t.sent}
            for ticket in self.tickets.values():
                ticket.packet_id = None
                ticket.body = ""
            raise

    def _scope(self, current: Grant, stage: Stage) -> None:
        if (
            type(current.revision) is not int
            or current.revision < 1
            or current.revision != self.original.revision
            or current.research is not True
        ):
            raise Blocked("授权已撤回，未发出的预留已释放。")
        if current.credential is not True:
            raise Blocked("缺少该通道的模拟凭据，暂停这一步。")
        if (
            type(current.provider) is not str
            or current.provider not in MODELS
            or current.provider != self.original.provider
            or current.model != self.original.model
            or current.model != MODELS[current.provider]
        ):
            raise Blocked("通道或模型版本改变，不替换模型。")
        if (
            type(current.tools) is not frozenset
            or current.tools != frozenset({TOOL})
            or current.tools != self.original.tools
        ):
            raise Blocked("本轮只读工具权限不足。")
        purpose = "send" if stage == "tool" else "followup"
        fields = frozenset({"sample"}) if stage == "tool" else FIELDS
        if current.materials != self.original.materials or not permitted(
            current.materials, purpose, len(self.steps), fields
        ):
            raise Blocked("样例或派生字段未获准用于本次请求。")

    def _body(self, stage: Stage) -> str:
        if stage == "verdict" and (self.tools != 1 or self.result is None):
            raise Blocked("只读复算尚未完成，不能继续。")
        body = request(self.original.provider, self.result if stage == "verdict" else None)
        return json.dumps(body, sort_keys=True, ensure_ascii=False)

    def reserve(self, stage: Stage) -> None:
        self.check(stage)
        encoded = self._body(stage)
        if stage in self.tickets:
            if self.tickets[stage].body != encoded:
                raise Blocked("同一申请的内容发生了变化。")
            return
        if self.grant.short.remaining is None or self.grant.weekly.remaining is None:
            raise Blocked("模拟余量未知，暂停本次请求。")
        if len(self.tickets) >= self.grant.allowance:
            raise Blocked("模拟可用额度不足，保留个人和在途额度。")
        self.tickets[stage] = Ticket(encoded)
        self.note("预留", "已在短期与周额度中预留一次合成调用。")

    def dispatch(self, stage: Stage) -> bool:
        ticket = self.tickets.get(stage)
        if ticket is None:
            raise Blocked("需先预留一次合成调用。")
        if ticket.sent:
            return False
        try:
            self.check(stage)
            if ticket.body != self._body(stage):
                raise Blocked("预留后的请求字段发生了变化。")
            if len(self.tickets) > self.grant.allowance:
                raise Blocked("额度已变化，未发送。")
        except Blocked:
            self.tickets.pop(stage, None)
            raise
        ticket.sent = True
        self.note("请求", "合成工具申请已登记。" if stage == "tool" else "已提交六例的合成复算值。")
        return True

    def settle(self, stage: Stage, data: bytes) -> Packet | None:
        ticket = self.tickets.get(stage)
        if ticket is None or not ticket.sent:
            raise Blocked("当前申请没有发送记录。")
        if ticket.receipt_id is not None:
            if (
                type(data) is not bytes
                or len(data) > MAX_BYTES
                or ticket.receipt_id != sha256(data).digest()
            ):
                self.conflict = True
                raise Blocked("同一申请的两份回执冲突。")
            self.duplicates += 1
            self.note("去重", "相同回执已登记，跳过重复用量和操作。")
            return None
        packet = parse(self.original.provider, stage, data)
        ticket.receipt_id = sha256(data).digest()
        ticket.tokens = packet.tokens
        self.note("核账", f"本次合成用量为 {packet.tokens} 个 token。")
        try:
            self.check(stage)
        except Blocked:
            # Usage remains reconcilable. A later grant cannot revive the body.
            self.stopped = True
            return Packet(packet.tokens, {})
        ticket.packet_id = _packet_id(packet)
        return packet

    def _bound(self, stage: Stage, packet: Packet) -> None:
        self.check(stage)
        ticket = self.tickets.get(stage)
        if (
            not ticket
            or type(packet) is not Packet
            or ticket.packet_id is None
            or ticket.packet_id != _packet_id(packet)
        ):
            raise Blocked("没有与本次请求匹配的回执。")

    def calculate(self, packet: Packet) -> None:
        self._bound("tool", packet)
        if self.tools or not permitted(self.grant.materials, "calculate", len(self.steps), FIELDS):
            raise Blocked("工具未获准或已经执行。")
        verify_tool(self.original.provider, packet)
        require_fixture(WINDOWS)
        self.result = replicate(WINDOWS)
        self.tools += 1
        self.note("工具", "只读复核六例收益、成本和基准。")

    def adopt(self, packet: Packet) -> None:
        self._bound("verdict", packet)
        if self.result is None:
            raise Blocked("缺少只读复算结果。")
        if self.adopted or not permitted(self.grant.materials, "adopt", len(self.steps), CLAIMS):
            raise Blocked("本轮结论未获准使用或已被采纳。")
        verify_verdict(packet, self.result)
        self.adopted = True

    def summary(self, scenario: CloudScenario, status: str, reason: str) -> dict:
        if status == "completed" and (not self.adopted or self.conflict):
            raise Blocked("结论尚未通过核验。")
        self.note("结果", reason)
        sent = [ticket for ticket in self.tickets.values() if ticket.sent]
        return dict(
            provider=self.original.provider,
            scenario=scenario,
            status=status,
            reason=reason,
            model=self.original.model,
            requests=len(sent),
            toolCalls=self.tools,
            remaining=max(0, self.grant.allowance - len(self.tickets)),
            allowance=self.original.allowance,
            pending=sum(ticket.receipt_id is None for ticket in sent),
            usageTokens=sum(ticket.tokens for ticket in sent),
            duplicateReceipts=self.duplicates,
            spentFen=0,
            externalRequests=0,
            localFallback=False,
            steps=list(self.steps),
        )


def validate_route(provider: CloudProvider, scenario: CloudScenario) -> None:
    if (
        type(provider) is not str
        or provider not in MODELS
        or type(scenario) is not str
        or scenario not in get_args(CloudScenario.__value__)
    ):
        raise ValueError("仅接受预设的云端协议和演练场景")


def replay_cloud(provider: CloudProvider, scenario: CloudScenario) -> dict:
    """All authority, usage and replies here are fictional. Never read actual credentials."""
    validate_route(provider, scenario)
    grant = Grant(provider, MODELS[provider], credential=scenario != "no_key")
    if scenario == "quota":
        grant = replace(grant, weekly=Quota(9, 8, 1))
    run = Rehearsal(grant)
    run.note("核权", "仅使用合成回执和模拟额度，不读取账户。")
    stages: tuple[Stage, ...] = ("tool", "verdict")
    try:
        for stage in stages:
            run.reserve(stage)
            if scenario == "revoked":
                run.grant = replace(grant, revision=grant.revision + 1, research=False)
                run.note("撤权", "在预留后撤回本轮授权。")
            if not run.dispatch(stage):
                raise Blocked("相同请求已登记，不重复发送。")
            if scenario == "timeout":
                return run.summary(scenario, "pending", "发送结果未知，保留一次占用，不自动重发。")
            if scenario == "stopped":
                run.stopped = True
                run.note("停止", "在回执到达前触发全局停止。")
            data = fixture(provider, stage, forbidden=scenario == "tool_denied")
            packet = run.settle(stage, data)
            if packet is None:
                raise Blocked("回执已消费。")
            if scenario == "duplicate":
                run.settle(stage, data)
            if stage == "tool":
                run.calculate(packet)
            else:
                run.adopt(packet)
    except Blocked as exc:
        status = "stopped" if run.stopped else "revoked" if not run.grant.research else "paused"
        return run.summary(scenario, status, str(exc))
    except ProbeError as exc:
        reason = "拒绝写入账本，未调用工具。" if exc.code == "tools" else "合成回执未通过校验。"
        return run.summary(scenario, "paused", reason)
    return run.summary(scenario, "completed", "两次合成回执与复算一致，策略仍未跑赢基准。")
