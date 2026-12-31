"""Static, constant-size synthetic operators. No source, URL, file or data parameter."""

from dataclasses import dataclass
from struct import iter_unpack, pack
from time import monotonic_ns
from typing import Literal

type Operator = Literal["mean_excess", "loss_share"]
type Refusal = Literal["code", "network", "write", "memory", "timeout"]

# Four relative returns in basis points, unrelated to the six-window B holdout.
# The immutable packed input is 16 bytes. The cap below is for that buffer alone.
_SAMPLE = pack("<4i", 120, -50, 40, 70)
_MAX_NS = 250_000_000


@dataclass(frozen=True, slots=True)
class ToolLimits:
    input_bytes: int = len(_SAMPLE)
    wall_ns: int = _MAX_NS

    def __post_init__(self) -> None:
        if (
            type(self.input_bytes) is not int
            or not 0 <= self.input_bytes <= len(_SAMPLE)
            or type(self.wall_ns) is not int
            or not 0 <= self.wall_ns <= _MAX_NS
        ):
            raise ValueError("只能收紧内置工具的输入与时限")


class Refused(ValueError):
    def __init__(self, code: Refusal):
        self.code: Refusal = code
        super().__init__("内置研究工具已拦截该请求")


def require_operator(name: object) -> None:
    # These are denial cases, never names dispatched to an interpreter or a client.
    if type(name) is not str or name not in ("mean_excess", "loss_share"):
        if type(name) is str and name in ("network", "write"):
            raise Refused("network" if name == "network" else "write")
        raise Refused("code")


def run_builtin(name: Operator, limits: ToolLimits = ToolLimits()) -> int:
    """Return one integer in basis points. Reject invalid requests before touching facts."""
    require_operator(name)
    if type(limits) is not ToolLimits:
        raise ValueError("工具上限无效")
    if len(_SAMPLE) > limits.input_bytes:
        raise Refused("memory")
    deadline = monotonic_ns() + limits.wall_ns
    total = count = 0
    for (excess,) in iter_unpack("<i", _SAMPLE):
        if monotonic_ns() >= deadline:
            raise Refused("timeout")
        total += 10_000 * (excess < 0) if name == "loss_share" else excess
        count += 1
    if monotonic_ns() >= deadline:
        raise Refused("timeout")
    result, remainder = divmod(total, count)
    if remainder:
        raise ValueError("固定样本无法精确表示为整数基点")
    return result
