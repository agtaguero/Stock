"""Two fictional exports. A repeatable delay, a different clock and a conflict."""

from datetime import datetime, timedelta

from .instruments import SHANGHAI
from .p2_freshness_demo import fixture
from .quote_evidence import COLUMNS

_DAY = datetime(2025, 3, 27, tzinfo=SHANGHAI)


def other() -> bytes:
    lines = [COLUMNS]
    for start, end in ((570, 690), (780, 897)):
        for at in range(start * 60, end * 60, 3):
            minute, second = divmod(at, 60)
            # A has no updates from 09:32 to 09:35. B's gap partially overlaps.
            if 574 <= minute < 576:
                continue
            event = _DAY + timedelta(seconds=at)
            lag = 1400 if minute == 780 else 700
            parts = (
                "SRC98",
                "600667.SH",
                _DAY.date().isoformat(),
                event.isoformat(),
                (event + timedelta(milliseconds=200)).isoformat(),
                (event + timedelta(milliseconds=500)).isoformat(),
                (event + timedelta(milliseconds=lag)).isoformat(),
                "2062" if minute == 780 and second == 0 else "2060",
                "2010",
                "trading",
                "raw",
            )
            lines.append(",".join(parts))
    return ("\n".join(lines) + "\n").encode()


def sample() -> dict:
    from .p2_joint import compare

    return compare(fixture(), other(), now=_DAY + timedelta(days=1))
