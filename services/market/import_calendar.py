"""Announced A-share market closures for local files and bounded research fixtures.

Inclusive MMDD ranges, in Shanghai time. The sources and later amendments are
listed in docs/evidence/p14/data.md. Nothing here grants live trading authority,
confirms a particular listing, or purports to identify individual suspensions.
"""

from datetime import date
from functools import cache

# Include cross-year closures under the year in which each day falls.
_CLOSURES = {
    2005: "0101-0103 0207-0215 0501-0508 1001-1009",
    2006: "0101-0103 0126-0205 0501-0507 1001-1008",
    2007: "0101-0103 0217-0225 0501-0507 1001-1007 1230-1231",
    2008: "0101 0206-0212 0404-0406 0501-0503 0607-0609 0913-0915 0929-1005",
    2009: "0101-0103 0125-0131 0404-0406 0501-0503 0528-0530 1001-1008",
    2010: "0101-0103 0213-0219 0403-0405 0501-0503 0614-0616 0922-0924 1001-1007",
    2011: "0101-0103 0202-0208 0403-0405 0430-0502 0604-0606 0910-0912 1001-1007",
    2012: "0101-0103 0122-0128 0402-0404 0429-0501 0622-0624 0930-1007",
    2013: "0101-0103 0209-0215 0404-0406 0429-0501 0610-0612 0919-0921 1001-1007",
    2014: "0101 0131-0206 0407 0501-0503 0602 0908 1001-1007",
    2015: "0101-0103 0218-0224 0405-0406 0501-0503 0620-0622 0903-0905 0927 1001-1007",
    2016: "0101-0103 0207-0213 0402-0404 0430-0502 0609-0611 0915-0917 1001-1007",
    2017: "0101-0102 0127-0202 0402-0404 0429-0501 0528-0530 1001-1008",
    2018: "0101 0215-0221 0405-0407 0429-0501 0616-0618 0922-0924 1001-1007 1230-1231",
    2019: "0101 0204-0210 0405-0407 0501-0504 0607-0609 0913-0915 1001-1007",
    2020: "0101 0124-0202 0404-0406 0501-0505 0625-0627 1001-1008",
    2021: "0101-0103 0211-0217 0403-0405 0501-0505 0612-0614 0919-0921 1001-1007",
    2022: "0101-0103 0131-0206 0403-0405 0430-0504 0603-0605 0910-0912 1001-1007",
    2023: "0101-0102 0121-0127 0405 0429-0503 0622-0624 0929-1006 1230-1231",
    2024: "0101 0209-0217 0404-0406 0501-0505 0610 0915-0917 1001-1007",
    2025: "0101 0128-0204 0404-0406 0501-0505 0531-0602 1001-1008",
    2026: "0101-0103 0215-0223 0404-0406 0501-0505 0619-0621 0925-0927 1001-1007",
    2027: "0101-0103 0205-0213 0403-0405 0501-0505 0609 0915 1001-1007",
}
FIRST_YEAR = min(_CLOSURES)
LAST_YEAR = max(_CLOSURES)


@cache
def _ranks() -> dict[int, int]:
    # Materialise once, on first import. Gap checks for thousands of pairs of
    # far-apart observations remain O(1) per pair regardless of calendar span.
    result: dict[int, int] = {}
    for year, ranges in _CLOSURES.items():
        closed: set[int] = set()
        for span in ranges.split():
            start, _, end = span.partition("-")
            first = date.fromisoformat(f"{year}{start}").toordinal()
            last = date.fromisoformat(f"{year}{end or start}").toordinal()
            closed.update(range(first, last + 1))
        for day in range(date(year, 1, 1).toordinal(), date(year + 1, 1, 1).toordinal()):
            if date.fromordinal(day).weekday() < 5 and day not in closed:
                result[day] = len(result) + 1
    return result


def session_number(day: date) -> int | None:
    """Rank open sessions from 1. Return 0 for closures, None outside coverage."""
    if day.weekday() >= 5:
        return 0
    return _ranks().get(day.toordinal(), 0) if day.year in _CLOSURES else None
