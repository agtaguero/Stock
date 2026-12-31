"""R1: calendar and admission only. There is deliberately no return field."""

from dataclasses import dataclass
from datetime import date, timedelta

from services.market.instruments import is_session, next_session

FROZEN = date(2026, 12, 30)
FIRST = date(2027, 1, 4)
AS_OF = date(2027, 1, 28)
OTHER_START = date(2027, 1, 22)
HOLD = 5
REQUIRED = 60


def following(day: date) -> tuple[date, ...]:
    """Five *subsequent* opens, including the fifth close for review."""
    if type(day) is not date or not is_session(day):
        raise ValueError("须从已核开市日开始")
    days = []
    for _ in range(HOLD):
        day = next_session(day)
        days.append(day)
    return tuple(days)


@dataclass(frozen=True, slots=True)
class Signal:
    number: int
    name: str
    day: date

    def __post_init__(self):
        if (
            type(self.number) is not int
            or not 1 <= self.number <= 999
            or type(self.name) is not str
            or not self.name.strip()
        ):
            raise ValueError("缺少合成试验编号与名称")
        if type(self.day) is not date or not FIRST <= self.day <= AS_OF or not is_session(self.day):
            raise ValueError("不得将旧版或未到时的资料纳入本期")

    @property
    def key(self) -> str:
        return f"N{self.number:03d}"


# Existing fictional dates and issuers from the approved design. No hidden
# outcomes, placeholder yields, archive snapshots, or model responses.
REGISTERED = tuple(
    Signal(i, name, date(2027, 1, d))
    for i, (d, name) in enumerate(
        (
            (5, "临汀软件"),
            (8, "云桥电力"),
            (13, "海川精工"),
            (15, "衡岳仪器"),
            (21, "松云材料"),
            (26, "青禾制造"),
        ),
        1,
    )
)


def for_close(day: date, rows: tuple[Signal, ...] = REGISTERED) -> dict:
    if type(day) is not date or not FROZEN <= day <= AS_OF:
        raise ValueError("本例只展示封存后至一月二十八日的三十个自然日")
    visible: dict[str, Signal] = {}
    for signal in rows:
        if signal.day > day:
            continue
        if visible.setdefault(signal.key, signal) != signal:
            raise ValueError("同一编号的封存信号冲突")
    seen: dict[tuple[str, date], str] = {}
    last: dict[str, tuple[date, str]] = {}
    records = []
    matured = valid = 0
    for signal in sorted(visible.values(), key=lambda s: (s.day, s.number)):
        if (signal.name, signal.day) in seen:
            raise ValueError("同名同日不能改号重复收录")
        seen[signal.name, signal.day] = signal.key
        period = following(signal.day)
        progress = sum(d <= day for d in period)
        prior = last.get(signal.name)
        merged = prior[1] if prior and prior[0] >= period[0] else None
        if not merged:
            last[signal.name] = (period[-1], signal.key)
        due = progress == HOLD
        matured += int(due)
        valid += int(due and not merged)
        records.append(
            dict(
                id=signal.key,
                name=signal.name,
                signal=signal.day.isoformat(),
                observed=progress,
                review=period[-1].isoformat(),
                mergedInto=merged,
            )
        )
    # The separately approved observation account starts on its first day.
    n = (day - OTHER_START).days
    observation = sum(is_session(OTHER_START + timedelta(days=i)) for i in range(n + 1))
    return dict(
        date=day.isoformat(),
        session=is_session(day),
        records=records,
        mature=matured,
        effective=valid,
        lowTurnoverDays=observation,
    )


def register() -> dict:
    return dict(
        version="v3.3",
        horizon=HOLD,
        required=REQUIRED,
        first=FIRST.isoformat(),
        legacyExploratory=164,
        legacyUsed=86,
        days=[for_close(FROZEN + timedelta(days=n)) for n in range((AS_OF - FROZEN).days + 1)],
    )
