"""A separate, synthetic ChatGPT plan-usage path. No account, OAuth flow or HTTP transport.

The ordinary metered API fixture is never used as a fallback. The owner, environment,
directory and allowance are made-up constants and cannot unlock real inference.
"""

import json
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal

from packages.contracts.research import Permissions, ResearchOptions
from services.quant.pilot_study import SOURCE, WINDOWS, replicate, require_fixture

from .model_protocol import ProbeError, parse_object
from .p2_stream import read_stream
from .pilot_cloud import CLAIMS, FIELDS, SYNTHETIC, Blocked
from .pilot_protocol import MODELS, verify_verdict
from .policy import Candidate, Channel, Material, Quota, eligibility, permitted

PIN = MODELS["openai"]
VERSION = "demo-revision-1"
SCOPE = "chatgpt.tokens.use.direct"
_LOCATIONS = {"test-desktop": "local", "test-private-vm": "server"}
_CATALOGUE = (
    Candidate(
        "subscription",
        PIN,
        VERSION,
        frozenset({"structured", "evidence"}),
        frozenset({"local", "server"}),
        True,
    ),
)
_RIGHTS = ResearchOptions(
    permissions=Permissions(research=True, send=True), recipient="subscription"
)


@dataclass(frozen=True, slots=True)
class Access:
    """Fictitious control values. Login, host consent and plan access are independent."""

    host: Literal["test-desktop", "test-private-vm"] = "test-desktop"
    approved_host: str | None = None
    workspace: str = "test-workspace"
    approved_workspace: str | None = None
    scopes: frozenset[str] = frozenset()
    options: ResearchOptions = field(
        default_factory=lambda: ResearchOptions(permissions=Permissions())
    )
    channel: Channel = Channel(False, False, "local", False, Quota(None, 0, 0), Quota(None, 0, 0))
    models: tuple[Candidate, ...] = ()
    revision: int = 0
    until: int = 0
    materials: tuple[Material, ...] = ()
    within_plan_confirmed: bool = False
    stopped: bool = False


def consent_fixture() -> Access:
    return Access(
        approved_host="test-desktop",
        approved_workspace="test-workspace",
        scopes=frozenset({SCOPE}),
        options=_RIGHTS.model_copy(deep=True),
        channel=Channel(True, True, "local", False, Quota(8, 3, 1), Quota(12, 8, 1)),
        models=_CATALOGUE,
        revision=1,
        until=20,
        materials=(SYNTHETIC,),
        within_plan_confirmed=True,
    )


def visible_slugs(body: bytes) -> tuple[str, ...]:
    """Parse display order for this sealed directory. No default or substitute model."""
    entries = parse_object(body).get("models")
    if not isinstance(entries, list) or len(entries) > 512:
        raise Blocked("合成模型目录无效")
    seen = set()
    names = []
    for item in entries:
        if not isinstance(item, dict):
            raise Blocked("合成模型目录无效")
        slug = item.get("slug")
        if type(slug) is not str or not slug or slug in seen:
            raise Blocked("合成型号缺失或重名")
        seen.add(slug)
        if item.get("visibility") == "list":
            if type(item.get("display_name")) is not str or not item["display_name"].strip():
                raise Blocked("缺少可显示名称")
            names.append(slug)
    return tuple(names)


def _allow(grant: Access, now: int) -> None:
    channel = grant.channel
    permissions = grant.options.permissions
    valid = (
        type(now) is int
        and type(grant.until) is int
        and 0 <= now < grant.until
        and type(grant.revision) is int
        and grant.revision >= 1
        and grant.stopped is False
        and grant.within_plan_confirmed is True
        and grant.host in _LOCATIONS
        and grant.host == grant.approved_host
        and grant.workspace == grant.approved_workspace == "test-workspace"
        and channel.location == _LOCATIONS[grant.host]
        and grant.options.recipient == "subscription"
        and channel.logged_in is True
        and channel.entitled is True
        and type(channel.background) is bool
        and type(grant.scopes) is frozenset
        and SCOPE in grant.scopes
        and not (
            permissions.pay
            or permissions.trade
            or permissions.search
            or permissions.writeTools
            or grant.options.budgetFen
        )
        and permissions.send is True
        and permissions.research is True
    )
    if not valid:
        raise Blocked("未确认本机或该后台的套餐权限")
    matches = [m for m in grant.models if m.model == PIN and m.recipient == "subscription"]
    if len(matches) != 1 or (channel.background and matches[0].unattended is not True):
        raise Blocked("目录、版本或执行环境不匹配")
    for window in (channel.short, channel.weekly):
        if not all(
            type(n) is int and 0 <= n < 2**53
            for n in (window.remaining, window.personal, window.pending)
        ):
            raise Blocked("余量未知")
    if reason := eligibility(
        grant.options, channel, grant.models, PIN, VERSION, grant.materials, FIELDS, now
    ):
        raise Blocked(reason)


def body(grant: Access, catalog: bytes, now: int) -> dict:
    """One text-only request. No tools or external context. No environment access."""
    _allow(grant, now)
    if PIN not in visible_slugs(catalog):
        raise Blocked("所选型号不可见，不采用替代项")
    require_fixture(WINDOWS)
    proof = replicate(WINDOWS)
    sample = dict(
        sample=SOURCE,
        unit="bp",
        grossBp=proof.gross,
        costBp=proof.cost,
        netBp=proof.net,
        benchmarkBp=proof.benchmark,
    )
    if sample.keys() != FIELDS:
        raise Blocked("未经核对的字段")
    return dict(
        model=PIN,
        store=False,
        stream=True,
        instructions="只复算虚构样例。返回仅含 sample、unit、netBp、excessBp、verdict 的 JSON，严格跑赢才是 passed，否则为 failed。",
        input=[dict(role="user", content=json.dumps(sample, separators=(",", ":")))],
    )


@dataclass(frozen=True, slots=True)
class Result:
    status: str
    attempts: int = 0
    accounted_tokens: int | None = None
    verified: bool = False
    external_requests: int = 0
    spent_fen: int = 0
    local_fallback: bool = False
    trades: int = 0


def rehearse(
    grant: Access,
    catalog: bytes,
    chunks: Iterable[bytes],
    *,
    on_receipt: Access | None = None,
    finish: int = 2,
) -> Result:
    """Exercise preflight, stream termination and post-response reauthorization separately."""
    try:
        body(grant, catalog, 1)
    except (Blocked, ProbeError):
        return Result("paused")
    answer = read_stream(chunks)
    if not answer.packet:
        return Result(answer.status, 1)
    tokens = answer.packet.tokens
    current = grant if on_receipt is None else on_receipt
    # An already used slot cannot be spent again. A late, complete receipt
    # accounts for its usage even if permission to use the answer has lapsed.
    if type(finish) is not int or finish < 1 or grant != current:
        return Result("accounted_only", 1, tokens)
    try:
        _allow(current, finish)
        if not permitted(current.materials, "adopt", finish, CLAIMS):
            raise Blocked("核对结果用途已过期")
    except Blocked:
        return Result("accounted_only", 1, tokens)
    try:
        verify_verdict(answer.packet, replicate(WINDOWS))
    except ProbeError:
        return Result("mismatch", 1, tokens)
    return Result("verified", 1, tokens, True)
