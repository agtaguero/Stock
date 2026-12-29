"""Wholly synthetic P0 verification inputs. Prices in fen, volumes in shares."""

from datetime import date, timedelta

from .datasets import CLOSE, MEMBER, SPLIT, Fact, ShareChange, Snapshot, freeze, instant

SYMBOL = "SYNTH:SPLIT:01"
DAYS = ("2026-12-25", "2026-12-28", "2026-12-29")
AS_OF = "2026-12-29T15:10:00+08:00"
MINUTE = "10:32:00"
MINUTE_DAYS = tuple(
    f"2026-12-{day:02d}" for day in range(1, 30) if date(2026, 12, day).weekday() < 5
)


def observation(
    day: str,
    field: str,
    value: int | str | ShareChange,
    clock: str,
    *,
    revision: int = 1,
    quality: str = "ok",
) -> Fact:
    stamp = f"{day}T{clock}+08:00"
    return Fact(
        instrument_id=SYMBOL,
        session_date=day,
        field=field,
        value=value,
        revision=revision,
        quality=quality,
        published_at=stamp,
        received_at=stamp,
        available_at=stamp,
    )


def sample_facts() -> tuple[Fact, ...]:
    prices = (
        observation(day, CLOSE, fen, "15:00:00")
        for day, fen in zip(DAYS, (2_000, 1_100, 1_200), strict=True)
    )
    minutes = (
        observation(day, f"volume_shares@{MINUTE}", 70_000, "10:33:00") for day in MINUTE_DAYS[:-1]
    )
    return (
        observation(MINUTE_DAYS[0], MEMBER, 1, "09:00:00"),
        *prices,
        observation(DAYS[1], SPLIT, ShareChange(1, 2), "09:00:00"),
        *minutes,
        observation(
            DAYS[-1], f"volume_shares@{MINUTE}", 559_800, "10:32:59", quality="incomplete_minute"
        ),
        observation(DAYS[-1], f"volume_shares@{MINUTE}", 564_200, "10:33:00", revision=2),
    )


def sample_snapshot(as_of: str = AS_OF) -> Snapshot:
    cutoff = instant(as_of)
    return freeze(
        sample_facts(),
        batch_id="p0-three-sessions/v1",
        as_of=as_of,
        sessions=[day for day in DAYS if date.fromisoformat(day) <= cutoff.date()],
        members=[SYMBOL],
        calendar_version="synthetic-december-2026/v1",
    )


def history_days() -> list[str]:
    """Fifty explicit synthetic business dates ending the day before the quote."""
    rows = []
    day = date.fromisoformat(DAYS[-1])
    while len(rows) < 50:
        day -= timedelta(days=1)
        if day.weekday() < 5:
            rows.append(day.isoformat())
    return rows[::-1]
