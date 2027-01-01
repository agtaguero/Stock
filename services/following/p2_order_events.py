"""Two possible outcomes of one frozen B-TEST plan. No dynamic subjects or orders."""

from datetime import datetime, timedelta
from enum import StrEnum

from services.market.instruments import SHANGHAI

from . import fixtures

ZERO = fixtures.OPEN.replace(tzinfo=SHANGHAI)


class Update(StrEnum):
    """Queue sequence and event revision have different meanings."""

    PLAN = "B1-P1"
    REFUSED = "B1-R1"
    ORDER = "B1-O1"
    MERGED = "B1-F2"
    CANCELLED = "B1-C1"
    CORRECTION = "B1-C1-R2"

    @property
    def plan(self) -> str:
        return "B1-P1"

    @property
    def version(self) -> int:
        """Position in the plan's update sequence, used only by the queue and mail threads."""
        return _SLOTS[self][0]

    @property
    def revision(self) -> int:
        return 2 if self is Update.CORRECTION else 1

    @property
    def subscription(self) -> datetime:
        return ZERO - timedelta(seconds=60)

    @property
    def start(self) -> datetime:
        return ZERO + timedelta(seconds=_SLOTS[self][1])

    @property
    def end(self) -> datetime:
        return ZERO + timedelta(seconds=_SLOTS[self][2])


# Earliest handoff, exclusive stop. At the first fill the order prompt
# becomes obsolete, even before the next confirmed batch is available.
_SLOTS = {
    Update.PLAN: (1, -60, 0),
    Update.REFUSED: (2, 0, 3600),
    Update.ORDER: (3, 0, 960),
    Update.MERGED: (4, 963, 1500),
    Update.CANCELLED: (5, 1500, 5100),
    Update.CORRECTION: (6, 1560, 5160),
}

# These labels are intentionally independent of raw event text. A default
# lock screen contains no quantity, cash amount, price, target or link.
LABELS = {
    Update.PLAN: ("计划已封存", "模拟目标有变，尚未委托，还需核对数量上限。"),
    Update.REFUSED: ("计划未通过", "模拟数量超过上限，B1-P1 失效，未产生委托。"),
    Update.ORDER: ("买入委托生效", "当时尚未成交，模拟委托最迟到 09:55 失效。"),
    Update.MERGED: ("两笔部分成交", "原 B1-O1 已部分成交，仍有余量。旧提示失效。"),
    Update.CANCELLED: ("余量已撤销", "B1-O1 的两笔模拟成交保留，未成交部分已撤销。"),
    Update.CORRECTION: ("更正 B1-C1", "补记 B1-C1 的终止原因为到期。两笔模拟成交及撤销不变。"),
}
