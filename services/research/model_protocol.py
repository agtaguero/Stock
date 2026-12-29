"""Synthetic extraction probes. Protocol conversion only, with no transport or account.

Only the two in-module inventions may be used here. The research fixture and imported
bars have their own rights and must never be substituted for these examples.
"""

import json
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

ProbeMode = Literal["extract", "locate", "aliases"]
LocalProtocol = Literal["llamacpp", "ollama"]
Protocol = Literal["llamacpp", "ollama", "openai", "deepseek", "qwen"]
MAX_BYTES = 128 * 1024
MAX_TOKENS = 128

_ERRORS = {
    "disabled": "仅在手动启动本次本机核验后执行",
    "config": "请核对协议、本机模型名、端口和时限",
    "local_only": "仅支持本机模型。使用 Ollama 时请关闭云功能并重启本机服务",
    "unavailable": "本机模型服务暂不可用，请核对启动状态和端口",
    "timeout": "本轮核验已超时，没有自动重试",
    "denied": "本机服务拒绝了请求，不会尝试使用凭据",
    "redirect": "本机服务要求跳转，已拒绝跟随",
    "malformed": "未收到符合协议的完整 JSON 回执",
    "oversize": "回执超过本机核验的大小上限",
    "model": "模型未加载或实际标识有变，请核对服务列出的完整模型名",
    "incomplete": "模型输出为空、截断或尚未完成",
    "refusal": "模型拒绝回答本次样例",
    "tools": "本机核验不允许工具调用或附加操作",
    "usage": "模型用量缺失、超出上限或合计不符",
    "mismatch": "回执未通过来源、可见版本、单位或金额复算",
    "citation": "没有选中本期归母净利润的原文行，整组不采用",
    "duplicate": "回执重复或未对应本轮请求",
}


class ProbeError(ValueError):
    """Only a fixed code and a safe, local message cross the service boundary."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(_ERRORS[code])


@dataclass(frozen=True, slots=True)
class Receipt:
    revision: int
    value_fen: int
    unit: str
    input_tokens: int
    output_tokens: int
    elapsed_ms: int
    row: str | None = None
    label: str | None = None


@dataclass(frozen=True, slots=True)
class _Filing:
    source: str
    revision: int
    available: datetime
    value: int


# Short citations identify exactly one observation, including its timestamp. Both
# schema alternatives are offered for both turns; the schema never encodes the answer.
_FILINGS = (
    _Filing("A", 1, datetime.fromisoformat("2025-04-02T09:05:00+08:00"), 123400),
    _Filing("B", 2, datetime.fromisoformat("2025-04-03T13:05:00+08:00"), 105600),
)


@dataclass(frozen=True, slots=True)
class _Cell:
    key: str
    label: str
    value: int


# A separate task. No amount is sent, no model-supplied amount is accepted.
# Position is local to the current source and changes in the amendment.
def _cells(filing: _Filing) -> tuple[_Cell, ...]:
    profit = _Cell("parent", "本期归母净利润", filing.value)
    revenue = _Cell("sales", "本期营业收入", 853100)
    last = _Cell("prior", "上期归母净利润", 98500)
    adjusted = _Cell("adjusted", "本期扣非归母净利润", 92700)
    if filing.revision == 1:
        return (revenue, profit, last, adjusted)
    return (last, adjusted, revenue, profit)


# A separate opt-in local exercise. Amounts remain internal. A distractor
# deliberately has the correct number but is from another accounting period.
_PARENT_TITLE = "本期归属于母公司股东的净利润"
_ALIAS_HINT = "本题的“本期归母净利润”全称为“本期归属于母公司股东的净利润”。请按完整科目名匹配。\n"


def _alias_cells(filing: _Filing) -> tuple[_Cell, ...]:
    target = _Cell("parent", _PARENT_TITLE, filing.value)
    prior = _Cell("prior", "上年同期归属于母公司股东的净利润", filing.value)
    net = _Cell("net", "本期净利润", 141500)
    minority = _Cell("minority", "本期少数股东损益", 18100)
    if filing.revision == 1:
        return (net, prior, target, minority)
    return (
        target,
        _Cell("adjusted", "本期扣除非经常性损益后的归母净利润", 92700),
        prior,
        _Cell("delta", "本期归母净利润增减额", -17800),
    )


def _catalogue_prompt(filing: _Filing, rows: tuple[_Cell, ...], *, aliases: bool = False) -> str:
    labels = {cell.label: f"R{i}" for i, cell in enumerate(rows, 1)}
    return (
        f"虚构公司 TEST，2024 年报，版本 {filing.revision}，可用时间 {filing.available.isoformat()}。\n"
        f"source={filing.source}，unit=分。\n"
        "在下面目录中查找“本期归母净利润”的行号（row）。只输出 JSON，包含 source、row 和 unit。\n"
        + (_ALIAS_HINT if aliases else "")
        + json.dumps(labels, ensure_ascii=False)
    )


def _prompt(filing: _Filing) -> str:
    return (
        "提取虚构财报的归母净利润。只输出一个 JSON 对象。"
        "原样抄录 source、value（整数）、unit 三项，不做换算，不解释。"
        f"value 有 {len(str(abs(filing.value)))} 位数字，不计负号，不能增减数字。\n"
        f"虚构公司 TEST，2024 年报，版本 {filing.revision}，可用时间 {filing.available.isoformat()}。\n"
        f"校对位数用的分组显示：{filing.value:,} 分。输出的整数不含分隔符。\n"
        f"归母净利润：source={filing.source}, value={filing.value}, unit=分"
    )


def _schema(locate: bool = False) -> dict[str, Any]:
    field = "row" if locate else "value"
    return {
        "type": "object",
        "properties": {
            "source": {"type": "string", "enum": ["A", "B"]},
            field: {"type": "string", "enum": ["R1", "R2", "R3", "R4"]}
            if locate
            else {"type": "integer"},
            "unit": {"type": "string", "enum": ["分", "元"]},
        },
        "required": ["source", field, "unit"],
        "additionalProperties": False,
    }


def _body(
    protocol: Protocol,
    model: str,
    filing: _Filing,
    rows: tuple[_Cell, ...] = (),
    *,
    aliases: bool = False,
) -> dict[str, Any]:
    prompt = _catalogue_prompt(filing, rows, aliases=aliases) if rows else _prompt(filing)
    schema = {"name": "filing", "strict": True, "schema": _schema(bool(rows))}
    base = {"model": model, "stream": False}
    if protocol == "openai":
        return {
            **base,
            "input": prompt,
            "text": {"format": {"type": "json_schema", **schema}},
            "store": False,
            "max_output_tokens": MAX_TOKENS,
        }
    chat = {**base, "messages": [{"role": "user", "content": prompt}]}
    if protocol == "ollama":
        return {
            **chat,
            "format": schema["schema"],
            "options": {"temperature": 0, "num_predict": MAX_TOKENS},
            "think": False,
        }
    chat["max_tokens"] = MAX_TOKENS
    if protocol == "deepseek":
        return {
            **chat,
            "response_format": {"type": "json_object"},
            "thinking": {"type": "disabled"},
        }
    chat["response_format"] = {"type": "json_schema", "json_schema": schema}
    if protocol == "qwen":
        return {**chat, "enable_thinking": False}
    return {**chat, "temperature": 0, "chat_template_kwargs": {"enable_thinking": False}}


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ProbeError("malformed")
    return result


def _invalid_number(_: str) -> None:
    raise ProbeError("malformed")


def as_object(value: object) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ProbeError("malformed")
    return value


def parse_object(data: bytes) -> dict[str, Any]:
    if len(data) > MAX_BYTES:
        raise ProbeError("oversize")
    try:
        return as_object(
            json.loads(
                data.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_invalid_number
            )
        )
    except ProbeError:
        raise
    except (ValueError, RecursionError):
        raise ProbeError("malformed") from None


def _only(items: object) -> dict[str, Any]:
    if not isinstance(items, list) or len(items) != 1:
        raise ProbeError("malformed")
    return as_object(items[0])


def _tokens(usage: dict[str, Any], prompt: str, completion: str) -> tuple[int, int]:
    incoming = usage.get(prompt)
    outgoing = usage.get(completion)
    if (
        type(incoming) is not int
        or not 1 <= incoming <= 1_000_000
        or type(outgoing) is not int
        or not 1 <= outgoing <= MAX_TOKENS
    ):
        raise ProbeError("usage")
    if prompt != "prompt_eval_count":
        total = usage.get("total_tokens")
        if type(total) is not int or total != incoming + outgoing:
            raise ProbeError("usage")
    return incoming, outgoing


def _extract(protocol: Protocol, raw: dict[str, Any]) -> tuple[str, int, int]:
    if protocol == "ollama":
        if raw.get("done") is not True or raw.get("done_reason") != "stop":
            raise ProbeError("incomplete")
        message = as_object(raw.get("message"))
        tokens = _tokens(raw, "prompt_eval_count", "eval_count")
        content = message.get("content")
    elif protocol == "openai":
        if raw.get("object") != "response" or raw.get("status") != "completed":
            raise ProbeError("incomplete")
        output = raw.get("output")
        # Some reasoning models include a reasoning item before the final
        # message. It is never logged or considered a second source of facts.
        if isinstance(output, list) and output and as_object(output[0]).get("type") == "reasoning":
            if output[0].get("status") not in (None, "completed"):
                raise ProbeError("incomplete")
            output = output[1:]
        message = _only(output)
        if message.get("type") != "message":
            raise ProbeError("tools")
        if message.get("status") != "completed":
            raise ProbeError("incomplete")
        item = _only(message.get("content"))
        if item.get("type") == "refusal":
            raise ProbeError("refusal")
        if item.get("type") != "output_text":
            raise ProbeError("malformed")
        content = item.get("text")
        tokens = _tokens(as_object(raw.get("usage", {})), "input_tokens", "output_tokens")
    else:
        if raw.get("object") != "chat.completion":
            raise ProbeError("malformed")
        choice = _only(raw.get("choices"))
        if type(choice.get("index")) is not int or choice["index"] != 0:
            raise ProbeError("malformed")
        if choice.get("finish_reason") != "stop":
            raise ProbeError("incomplete")
        message = as_object(choice.get("message"))
        tokens = _tokens(as_object(raw.get("usage", {})), "prompt_tokens", "completion_tokens")
        content = message.get("content")
    if message.get("role") != "assistant":
        raise ProbeError("malformed")
    if message.get("refusal") is not None:
        raise ProbeError("refusal")
    if (
        message.get("tool_calls") not in (None, [])
        or message.get("function_call") is not None
        or message.get("images") not in (None, [])
    ):
        raise ProbeError("tools")
    if not isinstance(content, str) or not content.strip():
        raise ProbeError("incomplete")
    return content, *tokens


def _verify(content: str, expected: _Filing, rows: tuple[_Cell, ...] = ()) -> str | None:
    try:
        claim = parse_object(content.encode("utf-8"))
    except UnicodeError:
        raise ProbeError("malformed") from None
    cited = next((f for f in _FILINGS if f.source == claim.get("source")), None)
    if (
        set(claim) != {"source", "row" if rows else "value", "unit"}
        or cited is None
        or cited.available != expected.available
        or cited.revision != expected.revision
        or cited.value != expected.value
        or claim["unit"] != "分"
    ):
        raise ProbeError("mismatch")
    if rows:
        row = claim["row"]
        if not isinstance(row, str) or not re.fullmatch(r"R[1-4]", row):
            raise ProbeError("citation")
        cell = rows[int(row[1]) - 1]
        # A decoy can have the exact same monetary value. The field, period and
        # pinned source still have to match the requested fact independently.
        if cell.key != "parent" or cell.value != expected.value:
            raise ProbeError("citation")
        return row
    if type(claim["value"]) is not int or claim["value"] != expected.value:
        raise ProbeError("mismatch")
    return None


class ProbeSession:
    """One sequential, in-memory verification. No retries, scheduler or durable ledger."""

    def __init__(self, protocol: Protocol, model: str, *, mode: ProbeMode = "extract"):
        if mode == "aliases" and protocol not in ("ollama", "llamacpp"):
            raise ProbeError("local_only")
        if mode not in ("extract", "locate", "aliases"):
            raise ProbeError("config")
        if (
            protocol not in ("llamacpp", "ollama", "openai", "deepseek", "qwen")
            or not isinstance(model, str)
            or len(model) > 128
            or not re.fullmatch(
                r"[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?", model
            )
        ):
            raise ProbeError("config")
        if protocol in ("llamacpp", "ollama") and re.search("cloud|remote", model, re.I):
            raise ProbeError("local_only")
        self._mode = mode
        self._rows: tuple[_Cell, ...] = ()
        self._model = model
        self._protocol: Protocol = protocol
        self._ids: set[str] = set()
        self._sent = 0
        self._pending: _Filing | None = None

    def request(self) -> dict[str, Any]:
        if self._sent != len(self._ids) or self._sent >= len(_FILINGS):
            raise ProbeError("duplicate")
        self._pending = _FILINGS[self._sent]
        self._sent += 1
        if self._mode == "aliases":
            self._rows = _alias_cells(self._pending)
            return _body(self._protocol, self._model, self._pending, self._rows, aliases=True)
        self._rows = _cells(self._pending) if self._mode == "locate" else ()
        return _body(self._protocol, self._model, self._pending, self._rows)

    def accept(self, data: bytes, *, elapsed_ms: int = 0) -> Receipt:
        filing, self._pending = self._pending, None
        if filing is None:
            raise ProbeError("duplicate")
        raw = parse_object(data)
        if raw.get("error") is not None:
            raise ProbeError("unavailable")
        if raw.get("remote_host") or raw.get("remote_model"):
            raise ProbeError("local_only")
        if raw.get("truncated") or raw.get("incomplete_details") is not None:
            raise ProbeError("incomplete")
        if raw.get("tools") or raw.get("tool_calls") or raw.get("function_call"):
            raise ProbeError("tools")
        if raw.get("model") != self._model:
            raise ProbeError("model")
        key = raw.get("created_at" if self._protocol == "ollama" else "id")
        if not isinstance(key, str) or not key or key.strip() != key or len(key) > 256:
            raise ProbeError("malformed")
        if self._protocol == "ollama":
            try:
                at = datetime.fromisoformat(key)
            except ValueError:
                raise ProbeError("malformed") from None
            if at.tzinfo is None:
                raise ProbeError("malformed")
            key = at.isoformat()
        if key in self._ids:
            raise ProbeError("duplicate")
        content, incoming, outgoing = _extract(self._protocol, raw)
        row = _verify(content, filing, self._rows)
        value = self._rows[int(row[1]) - 1].value if row else filing.value
        self._ids.add(key)
        # Only the local fixture can supply this label. Free model text is never returned.
        label = self._rows[int(row[1]) - 1].label if row and self._mode == "aliases" else None
        return Receipt(filing.revision, value, "分", incoming, outgoing, elapsed_ms, row, label)
