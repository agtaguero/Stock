"""D's isolated, offline, typed verdict for one registered synthetic announcement.

Only fixed protocol exercises are supported. A local slot ID never authenticates a
provider. The single-turn parser has no transport, files, key, retries or fallback.
"""

import json
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.research.model_protocol import MAX_BYTES, ProbeError, parse_object
from services.research.p2_chat import normalize
from services.research.p2_pairing import Role, announcement
from services.research.p2_stream import read_stream
from services.research.pilot_protocol import MODELS, parse

type Status = Literal["ok", "cut", "envelope", "usage", "identity", "answer"]
PROVIDERS: tuple[CloudProvider, ...] = ("openai", "deepseek", "qwen")
FEES = {"openai": 2, "deepseek": 3, "qwen": 4}


@dataclass(frozen=True, slots=True)
class Task:
    provider: CloudProvider
    number: int
    role: Role = "lead"

    def __post_init__(self) -> None:
        announcement(self.number)
        if (
            type(self.provider) is not str
            or self.provider not in PROVIDERS
            or type(self.role) is not str
            or self.role not in ("lead", "reviewer")
            or (self.role == "reviewer" and (self.provider, self.number) != ("openai", 2))
        ):
            raise ValueError("未登记的岗位或通道")

    def identity(self) -> dict[str, str | int]:
        return {
            "task": f"D20/{self.provider}/{self.role}/{self.number:02}",
            "question": self.number,
            "channel": self.provider,
            "role": self.role,
            "model": MODELS[self.provider],
        }

    def assignment(self) -> dict[str, str | int]:
        income, expense = announcement(self.number)
        return {
            **self.identity(),
            "incomeFen": income,
            "expenseFen": expense,
            "instruction": "净额为收入减支出。仅提交身份五项和整数 netFen。",
        }


@dataclass(frozen=True, slots=True)
class Receipt:
    state: Status
    tokens: int | None = None
    answer: int | None = None


def stream_question(provider: CloudProvider, question: dict) -> bytes:
    """Fixed JSON-only envelope for offline exercises. Never connects to a service."""
    if type(provider) is not str or provider not in PROVIDERS:
        raise ValueError("未知演练通道")
    content = json.dumps(question, ensure_ascii=False, separators=(",", ":"))
    user = [dict(role="user", content=content)]
    options: dict
    if provider == "openai":
        options = dict(input=user, store=False, max_output_tokens=128)
    else:
        options = dict(messages=user, max_tokens=128, stream_options=dict(include_usage=True))
        if provider == "deepseek":
            options["thinking"] = {"type": "disabled"}
        else:
            options["enable_thinking"] = False
    return json.dumps(
        dict(model=MODELS[provider], stream=True, **options),
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode()


def read_object(provider: CloudProvider, chunks: Iterable[bytes]) -> Receipt | tuple[dict, int]:
    """Only an admitted, complete synthetic stream may carry an answer and token count."""
    if type(provider) is not str or provider not in PROVIDERS:
        return Receipt("identity")
    if provider == "openai":
        result = read_stream(chunks)
        if result.packet is None:
            return Receipt("cut" if result.status == "interrupted" else "envelope")
        packet = result.packet
    else:
        try:
            envelope = normalize(provider, chunks)
            packet = parse(provider, "verdict", envelope.wire)
        except ProbeError as exc:
            if exc.code == "usage":
                return Receipt("usage")
            return Receipt("cut" if exc.code == "incomplete" else "envelope")
    raw = packet.payload.get("text")
    if type(raw) is not str:
        return Receipt("answer", packet.tokens)
    try:
        data = parse_object(raw.encode("utf-8"))
    except (ProbeError, UnicodeError):
        return Receipt("answer", packet.tokens)
    return data, packet.tokens


def decode(task: Task, chunks: Iterable[bytes]) -> Receipt:
    """First admit the whole envelope and usage, then bind the answer to this task."""
    parsed = read_object(task.provider, chunks)
    if isinstance(parsed, Receipt):
        return parsed
    data, tokens = parsed
    identity = task.identity()
    if any(type(data.get(k)) is not type(v) or data[k] != v for k, v in identity.items()):
        return Receipt("identity", tokens)
    answer = data.get("netFen")
    if (
        data.keys() != identity.keys() | {"netFen"}
        or type(answer) is not int
        or abs(answer) > 10**9
    ):
        return Receipt("answer", tokens)
    return Receipt("ok", tokens, answer)


@dataclass(frozen=True, slots=True)
class Delivery:
    task: Task
    seconds: int
    transcript: bytes = field(repr=False)

    def __post_init__(self) -> None:
        if (
            type(self.task) is not Task
            or type(self.seconds) is not int
            or not 0 <= self.seconds <= 3600
            or type(self.transcript) is not bytes
            or len(self.transcript) > MAX_BYTES
        ):
            raise ValueError("交接记录不完整")

    @property
    def arrived(self) -> int:
        return (self.task.number - 1) * 60 + self.seconds

    def inspect(self) -> Receipt:
        # Splits HTTP records, JSON keys and UTF-8 sequences alike.
        return decode(
            self.task, (self.transcript[i : i + 17] for i in range(0, len(self.transcript), 17))
        )
