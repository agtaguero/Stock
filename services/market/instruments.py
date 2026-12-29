"""Exchange dates and minute labels for the offline mainland-equity fixture.

The fixture calendar is intentionally bounded. It cannot authorize a live
trading day or silently extrapolate future holidays using weekdays.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from enum import StrEnum
from zoneinfo import ZoneInfo

SHANGHAI = ZoneInfo("Asia/Shanghai")
DEMO_DAY = date(2026, 12, 29)
# Each opening minute is labelled by its start. The closing auction is
# represented by one 14:57–15:00 interval, not three synthetic trades.
OPEN = 9 * 3600 + 30 * 60
BREAK = 11 * 3600 + 30 * 60
RESUME = 13 * 3600
AUCTION = 14 * 3600 + 57 * 60
CLOSE = 15 * 3600
STARTS = (*range(OPEN, BREAK, 60), *range(RESUME, AUCTION + 1, 60))
ENDS = tuple(minute + 60 for minute in STARTS[:-1]) + (CLOSE,)

_HOLIDAYS = {
    2025: {
        "01-01",
        "01-28",
        "01-29",
        "01-30",
        "01-31",
        "02-03",
        "02-04",
        "04-04",
        "05-01",
        "05-02",
        "05-05",
        "06-02",
        "10-01",
        "10-02",
        "10-03",
        "10-06",
        "10-07",
        "10-08",
    },
    2026: {
        "01-01",
        "01-02",
        "02-16",
        "02-17",
        "02-18",
        "02-19",
        "02-20",
        "02-23",
        "04-06",
        "05-01",
        "05-04",
        "05-05",
        "06-19",
        "09-25",
        "10-01",
        "10-02",
        "10-05",
        "10-06",
        "10-07",
    },
}


@dataclass(frozen=True, slots=True)
class Instrument:
    """A listing, independent of the current ticker list and display name."""

    exchange: str
    product: str
    code: str
    listed: date
    delisted: date | None = None

    def __post_init__(self) -> None:
        if self.exchange not in ("XSHG", "XSHE") or self.product not in ("stock", "index"):
            raise ValueError("演示仅覆盖沪深股票和指数")
        if len(self.code) != 6 or not self.code.isascii() or not self.code.isdigit():
            raise ValueError("沪深证券代码须为六位数字")
        if self.delisted is not None and self.delisted <= self.listed:
            raise ValueError("有效期为空")

    @property
    def instrument_id(self) -> str:
        # Delisting never changes the identity of earlier observations.
        return f"{self.exchange}/{self.product}/{self.code}@{self.listed}"

    def active_on(self, day: date) -> bool:
        return self.listed <= day and (self.delisted is None or day < self.delisted)


class Phase(StrEnum):
    CLOSED = "closed"
    PRE_OPEN = "pre_open"
    OPEN_AUCTION = "open_auction"
    WAIT = "open_wait"
    CONTINUOUS = "continuous"
    LUNCH = "lunch"
    CLOSE_AUCTION = "close_auction"
    AFTER = "after_close"


def is_session(day: date) -> bool:
    if day.year not in _HOLIDAYS:
        raise ValueError("演示日历不覆盖该年份")
    return day.weekday() < 5 and day.isoformat()[5:] not in _HOLIDAYS[day.year]


def next_session(day: date) -> date:
    while True:
        day += timedelta(days=1)
        if is_session(day):
            return day


def local(stamp: datetime) -> datetime:
    if not isinstance(stamp, datetime) or stamp.utcoffset() is None:
        raise ValueError("需要带时区的时间")
    return stamp.astimezone(SHANGHAI)


def phase(stamp: datetime) -> Phase:
    stamp = local(stamp)
    if not is_session(stamp.date()):
        return Phase.CLOSED
    clock = stamp.time()
    if clock < time(9, 15):
        return Phase.PRE_OPEN
    if clock < time(9, 25):
        return Phase.OPEN_AUCTION
    if clock < time(9, 30):
        return Phase.WAIT
    if time(11, 30) <= clock < time(13):
        return Phase.LUNCH
    if clock < time(14, 57):
        return Phase.CONTINUOUS
    if clock < time(15):
        return Phase.CLOSE_AUCTION
    return Phase.AFTER


def hhmmss(second: int) -> str:
    return f"{second // 3600:02d}:{second // 60 % 60:02d}:{second % 60:02d}"


def minute_gaps(labels: Iterable[str], *, as_of: datetime) -> tuple[str, ...]:
    """Compare *finished* bars of one listing/session to expected start labels.

    Lunch, the closing auction and a still-forming candle are natural gaps.
    The caller handles independently confirmed suspensions and entitlement.
    """
    stamp = local(as_of)
    seconds = stamp.hour * 3600 + stamp.minute * 60 + stamp.second
    expected = (
        {hhmmss(start) for start, end in zip(STARTS, ENDS, strict=True) if end <= seconds}
        if is_session(stamp.date())
        else set()
    )
    seen: set[str] = set()
    for label in labels:
        if label not in expected or label in seen:
            raise ValueError("分钟标签无效、重复或尚未结束")
        seen.add(label)
    return tuple(sorted(expected - seen))


def replay_second(at: str) -> int:
    clock = time.fromisoformat(at)
    if clock.isoformat() != at or len(at) != 8 or not time(9, 30) <= clock <= time(17, 20):
        raise ValueError("演示时间采用上海时间 09:30:00 至 17:20:00")
    return clock.hour * 3600 + clock.minute * 60 + clock.second
