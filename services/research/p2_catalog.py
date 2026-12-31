"""Read-only cloud catalog snapshots. This module has no network or login methods.

Scope and page metadata come from the local controller, never from model text.
Local reference numbers stand in for account/workspace identities. Persist no
workspace names, header values, request IDs, pricing text or raw responses.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Literal

from packages.contracts.pilot_research import CloudProvider
from packages.contracts.research import Location

from .model_protocol import MAX_BYTES, ProbeError, parse_object
from .pilot_cloud import Blocked

type Kind = Literal["models", "authorized-inference"]
KEY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}")
MAX_ITEMS = 1024
MAX_PAGES = 64
MAX_TOTAL = 4 * 1024 * 1024


def _check(test: bool) -> None:
    if not test:
        raise Blocked("模型目录不完整或与本批次不符")


def natural(value: object, low: int = 0, high: int = 2**53 - 1) -> bool:
    return type(value) is int and low <= value <= high


@dataclass(frozen=True, slots=True)
class Scope:
    provider: CloudProvider
    account: int
    workspace: int
    location: Location
    host: int
    revision: int

    def __post_init__(self) -> None:
        _check(
            self.provider in ("openai", "deepseek", "qwen") and self.location in ("local", "server")
        )
        _check(all(natural(n, 1) for n in (self.account, self.workspace, self.host, self.revision)))


@dataclass(frozen=True, slots=True)
class Page:
    scope: Scope
    batch: int
    at: int
    kind: Kind
    body: bytes = field(repr=False)

    def __post_init__(self) -> None:
        _check(type(self.scope) is Scope and natural(self.batch, 1) and natural(self.at))
        _check(
            self.kind == "models"
            or (self.kind == "authorized-inference" and self.scope.provider == "qwen")
        )
        _check(type(self.body) is bytes and 0 < len(self.body) <= MAX_BYTES)


@dataclass(frozen=True, slots=True)
class Listing:
    """An identifier is not a version. Absence of rights evidence stays unknown."""

    key: str
    title: str
    inference: bool | None = None
    text: bool | None = None
    tool_hint: bool | None = None
    context: int | None = None
    output: int | None = None


@dataclass(frozen=True, slots=True)
class Snapshot:
    scope: Scope
    batch: int
    started: int
    observed: int
    entries: tuple[Listing, ...]
    rights_observed: bool

    def get(self, key: str) -> Listing | None:
        return next((e for e in self.entries if e.key == key), None)


def _object(payload: bytes) -> dict[str, Any]:
    try:
        if type(payload) is not bytes:
            raise Blocked("缺少目录响应")
        body = parse_object(payload)
    except ProbeError:
        raise Blocked("模型目录格式待核") from None
    _check(
        body.get("error") is None
        and body.get("code") is None
        and body.get("success", True) is True
        and body.get("has_more", False) is False
        and body.get("next_page") is None
    )
    return body


def _key(v: object, seen: set[str]) -> str:
    if type(v) is not str or not KEY.fullmatch(v) or v in seen:
        raise Blocked("模型 ID 重复、缺失或格式不符")
    seen.add(v)
    return v


def _title(value: object) -> str:
    if (
        type(value) is not str
        or not 0 < len(value) <= 120
        or not value.strip()
        or value != value.strip()
        or any(
            unicodedata.category(s) in ("Cc", "Cf", "Cs", "Zl", "Zp") or s in "<>" for s in value
        )
    ):
        raise Blocked("模型显示名待核")
    return value


def _items(rows: object, cap: int = MAX_ITEMS) -> list[dict[str, Any]]:
    if type(rows) is not list or len(rows) > cap or any(type(r) is not dict for r in rows):
        raise Blocked("模型条目类型或数量不符")
    return rows


def _labels(terms: object) -> frozenset[str] | None:
    if terms is None:
        return None
    if type(terms) is not list or len(terms) > 64:
        raise Blocked("能力说明待核")
    values = frozenset(_title(t) for t in terms)
    _check(len(terms) == len(values))
    return values


def _tokens(value: object) -> int | None:
    if value is None:
        return None
    if type(value) is not int or not natural(value, 1, 2**31 - 1):
        raise Blocked("上下文或输出上限待核")
    return value


def openai_list(body: bytes) -> tuple[Listing, ...]:
    seen: set[str] = set()
    shown = []
    for item in _items(_object(body).get("models"), 512):
        key = _key(item.get("slug"), seen)
        if item.get("visibility") == "list":
            shown.append(Listing(key, _title(item.get("display_name"))))
    return tuple(shown)


def _deepseek(page: Page) -> tuple[Listing, ...]:
    response = _object(page.body)
    _check(response.get("object") == "list")
    seen: set[str] = set()
    shown = []
    for item in _items(response.get("data")):
        _check(item.get("object") == "model" and item.get("owned_by") == "deepseek")
        key = _key(item.get("id"), seen)
        inp = _labels(item.get("input_modalities"))
        out = _labels(item.get("output_modalities"))
        text = True if inp is not None and out is not None else None
        if any(modalities is not None and "text" not in modalities for modalities in (inp, out)):
            text = False
        context = _tokens(item.get("context_window"))
        maximum = _tokens(item.get("max_output_tokens"))
        _check(not context or not maximum or context >= maximum)
        shown.append(
            Listing(key, _title(item.get("name", key)), text=text, context=context, output=maximum)
        )
    return tuple(shown)


def _number(value: object, low: int, high: int) -> int:
    if type(value) is not int or not natural(value, low, high):
        raise Blocked("百炼目录分页越界")
    return value


def _pages(pages: tuple[Page, ...], key: Literal["models", "permissions"]) -> list[dict[str, Any]]:
    # A page count or a partial response alone never proves completeness.
    result = []
    total = size = None
    for ordinal, page in enumerate(pages, 1):
        body = _object(page.body)
        output = body.get("output")
        if body.get("success") is not True or type(output) is not dict:
            raise Blocked("百炼目录未确认完成")
        if key == "permissions":
            for level in (body, output):
                _check(level.get("authorization_scope", "AUTHORIZED") == "AUTHORIZED")
                _check(level.get("action", "INFERENCE") == "INFERENCE")
        n = _number(output.get("total"), 0, MAX_ITEMS)
        width = _number(output.get("page_size"), 1, 200)
        index = _number(output.get("page_no"), 1, MAX_PAGES)
        if ordinal == 1:
            total, size = n, width
        _check(ordinal == index and n == total and width == size)
        rows = _items(output.get(key), width)
        _check(len(rows) == min(n - len(result), width) and (n == 0 or len(rows) > 0))
        result.extend(rows)
    _check(total == len(result) and (total != 0 or len(pages) == 1))
    return result


def _qwen(pages: tuple[Page, ...]) -> tuple[tuple[Listing, ...], bool]:
    catalogue = tuple(p for p in pages if p.kind == "models")
    rights = tuple(p for p in pages if p.kind == "authorized-inference")
    _check(bool(catalogue))
    decisions: dict[str, bool] = {}
    if rights:
        seen: set[str] = set()
        for row in _pages(rights, "permissions"):
            key = _key(row.get("model"), seen)
            flags = row.get("permissions")
            if type(flags) is not dict or type(flags.get("inference")) is not bool:
                raise Blocked("百炼推理权限待核")
            decisions[key] = flags["inference"]
    found: set[str] = set()
    entries = []
    for item in _pages(catalogue, "models"):
        key = _key(item.get("model"), found)
        if item.get("provider") != "qwen" or item.get("inference_provider") != "aliyun-bailian":
            continue
        features = _labels(item.get("features"))
        capabilities = _labels(item.get("capabilities"))
        # A missing match supplies no positive evidence, even on an authorized-only page.
        entries.append(
            Listing(
                key,
                _title(item.get("name")),
                decisions.get(key),
                "TG" in capabilities if capabilities is not None else None,
                "function-calling" in features if features is not None else None,
            )
        )
    return tuple(entries), bool(rights)


def observe(pages: tuple[Page, ...]) -> Snapshot:
    """A bounded, single fetch batch, preserving server order. Never combine profiles."""
    if (
        type(pages) is not tuple
        or not 0 < len(pages) <= MAX_PAGES
        or any(type(p) is not Page for p in pages)
    ):
        raise Blocked("模型目录缺页或超限")
    first = pages[0]
    _check(sum(len(page.body) for page in pages) <= MAX_TOTAL)
    _check(all(p.scope == first.scope and p.batch == first.batch for p in pages))
    _check(all(a.at <= b.at for a, b in zip(pages, pages[1:], strict=False)))
    rights = False
    if first.scope.provider == "qwen":
        entries, rights = _qwen(pages)
    else:
        _check(len(pages) == 1)
        entries = openai_list(first.body) if first.scope.provider == "openai" else _deepseek(first)
    return Snapshot(first.scope, first.batch, first.at, pages[-1].at, entries, rights)
