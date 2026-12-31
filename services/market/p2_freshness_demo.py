"""Generated, fictional collector readings. No market access, prices or current clock input."""

from datetime import datetime, timedelta

from .instruments import SHANGHAI
from .quote_evidence import COLUMNS

_DAY = datetime(2025, 3, 27, tzinfo=SHANGHAI)


def fixture() -> bytes:
    lines = [COLUMNS]

    def put(
        at: int,
        *,
        delivery_ms: int = 400,
        status: str = "trading",
        note: str = "",
    ) -> None:
        event = _DAY + timedelta(seconds=at)
        values = (
            "SRC99",
            "600667.SH",
            _DAY.date().isoformat(),
            event.isoformat(),
            "" if note == "no_publication" else (event + timedelta(milliseconds=100)).isoformat(),
            (event + timedelta(milliseconds=300)).isoformat(),
            "" if note == "undated" else (event + timedelta(milliseconds=delivery_ms)).isoformat(),
            "2061" if note == "other" else "2060",
            "2010",
            status,
            "raw",
        )
        lines.append(",".join(values))

    put(9 * 3600 + 25 * 60)
    for start, end in ((570, 690), (780, 897)):
        for at in range(start * 60, end * 60, 2):
            minute, second = divmod(at, 60)
            if 572 <= minute < 575:
                continue
            if minute == 613 and second == 4:
                put(at, note="other")
            if minute == 619 and second == 2:
                put(at, delivery_ms=4300)
            elif minute == 810:
                put(at, status="halted")
            elif minute == 823 and second == 8:
                put(at, note="no_publication")
            elif minute == 874 and second == 0:
                put(at, note="undated")
            else:
                put(at)
    put(15 * 3600)
    # A file is an unordered set. Supply newest records first.
    return ("\n".join([lines[0], *reversed(lines[1:])]) + "\n").encode()


def sample() -> dict:
    from .p2_freshness import assess

    return assess(fixture(), now=_DAY + timedelta(days=1))
