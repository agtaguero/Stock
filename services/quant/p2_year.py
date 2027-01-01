"""B-YEAR/1. A closed, historical experiment, never a stream or a trading rule.

Every eligible observation represents a *price change*, not a possible fill.
The book is deterministic. Raw user-selected CSV stays in the review page.
"""

import json
from collections.abc import Iterator
from dataclasses import dataclass, replace
from datetime import date, timedelta
from fractions import Fraction
from functools import cache
from hashlib import sha256
from math import comb
from random import Random
from typing import Any

from services.market.instruments import is_session

VERSION = "B-YEAR/1"
REGISTRATION = "7c7a34cc8d1c9c8e303e2c6bea6cc86f8eb7ac50"
NAMES = ("Q01", "Q02", "Q03", "REF")
RANGES = (
    ("inspection", date(2025, 1, 1), date(2025, 6, 30)),
    ("development", date(2025, 7, 1), date(2025, 12, 31)),
    ("reserved", date(2026, 1, 1), date(2026, 12, 31)),
)
UNIT = 10_000  # one basis point
CHANGE = 10_000 * UNIT
COST = 25 * UNIT
MINIMUM = 60
PER_QUARTER = 10
HEADER = "date,code,open,high,low,close,preclose,volume,adjustflag,tradestatus"


def stable(value: object) -> str:
    return json.dumps(
        value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False
    )


def digest(value: object) -> str:
    return sha256(stable(value).encode()).hexdigest()


def _round(v: Fraction) -> int:
    # Round half away from zero, once per security before taking the equal weight.
    mag = abs(v) + Fraction(1, 2)
    return (-1 if v < 0 else 1) * (mag.numerator // mag.denominator)


@cache
def days(begin: date, end: date) -> tuple[date, ...]:
    return tuple(
        d
        for offset in range((end - begin).days + 1)
        if is_session(d := begin + timedelta(days=offset))
    )


def _triples(dates: tuple[date, ...]) -> Iterator[tuple[date, date, date]]:
    yield from zip(dates[::3], dates[1::3], dates[2::3], strict=False)


@dataclass(frozen=True, slots=True)
class Bar:
    """The synthetic fixture uses whole fen. Imported files use the same ratios."""

    start: int
    high: int
    low: int
    close: int
    prior: int | None
    volume: int
    halted: bool = False

    def csv(self, day: date, key: str) -> str:
        def money(value: int | None) -> str:
            if value is None:
                return ""
            return f"{value // 100}.{value % 100:02d}"

        fields = (self.start, self.high, self.low, self.close, self.prior)
        return ",".join(
            (
                day.isoformat(),
                key,
                *map(money, fields),
                str(self.volume),
                "3",
                str(int(not self.halted)),
            )
        )


type Book = dict[str, dict[date, Bar]]


def sample() -> Book:
    """Generate base paths first so deliberate holes cannot change subsequent rows."""
    rng = Random(20270101)
    values: dict[str, int] = dict(zip(NAMES, (1000, 1500, 2000, 2500), strict=True))
    book: Book = {key: {} for key in NAMES}
    for day in days(RANGES[0][1], RANGES[-1][2]):
        common = rng.randint(-40, 40)
        for key in NAMES:
            prior = values[key]
            start = _round(Fraction(prior * (10_000 + rng.randint(-60, 60)), 10_000))
            close = _round(Fraction(start * (10_000 + common + rng.randint(-180, 180)), 10_000))
            book[key][day] = Bar(
                start,
                max(start, close) + 1,
                min(start, close) - 1,
                close,
                prior,
                rng.randint(10_000, 1_000_000),
            )
            values[key] = close
    for _, begin, end in RANGES:
        groups = list(_triples(days(begin, end)))
        del book["Q01"][groups[1][1]]
        d = groups[4][2]
        price = book["Q02"][d].prior
        if price is None:
            raise ValueError("unexpected missing price in fixture")
        book["Q02"][d] = Bar(price, price, price, price, price, 0, True)
        d = groups[7][0]
        book["Q03"][d] = replace(book["Q03"][d], prior=None)
        d = groups[10][2]
        ref = book["REF"][d]
        if ref.prior is None:
            raise ValueError("unexpected missing benchmark reference")
        book["REF"][d] = replace(ref, prior=ref.prior + 1)
        d = groups[13][1]
        a = book["Q01"][d]
        book["Q01"][d] = replace(a, start=a.close, low=a.close, high=a.close)
        d = groups[16][2]
        book["Q02"][d] = replace(book["Q02"][d], volume=9999)
    return book


def as_files(book: Book) -> dict[str, str]:
    return {
        key: "\n".join([HEADER, *(bar.csv(day, key) for day, bar in sorted(book[key].items()))])
        + "\n"
        for key in NAMES
    }


def _reason(rows: list[Bar | None], prefix: str, yesterday: list[Bar | None] | None = None) -> str:
    if any(r is None for r in rows):
        return prefix + "-missing"
    present = [r for r in rows if r is not None]
    if any(r.halted for r in present):
        return prefix + "-halted"
    if yesterday is None:
        return prefix + "-prior" if any(r.prior is None for r in present) else ""
    if any(p is None or p.close != r.prior for p, r in zip(yesterday, present, strict=True)):
        return prefix + "-basis"
    if any(r.low == r.high for r in present):
        return prefix + "-fixed"
    if any(r.volume < 10_000 for r in present):
        return prefix + "-volume"
    return ""


def picks(rows: list[Bar | None]) -> list[str] | None:
    """No exposure to prices or availability after the signal."""
    if len(rows) != 3 or _reason(rows, "signal"):
        return None
    ranked = {
        k: Fraction(r.close, r.prior)
        for k, r in zip(NAMES[:3], rows, strict=True)
        if r is not None and r.prior is not None
    }
    return [min(ranked, key=lambda k: (s * ranked[k], k)) for s in (-1, 1)]


def observe(book: Book, triple: tuple[date, date, date]) -> dict[str, Any]:
    signal = [book[k].get(triple[0]) for k in NAMES]
    selection = picks(signal[:3])
    why = _reason(signal, "signal")
    output = dict(days=[d.isoformat() for d in triple], picks=selection)
    if why:
        return {**output, "issue": why, "gross": None}
    entry = [book[k].get(triple[1]) for k in NAMES]
    leave = [book[k].get(triple[2]) for k in NAMES]
    why = _reason(entry, "open", signal) or _reason(leave, "close", entry)
    if why:
        return {**output, "issue": why, "gross": None}
    if selection is None:
        raise ValueError("missing signal")
    rates = {}
    for key in NAMES:
        first = book[key][triple[1]].start
        last = book[key][triple[2]].close
        rates[key] = _round(Fraction(CHANGE * (last - first), first))
    equal = _round(Fraction(sum(rates[k] for k in NAMES[:3]), 3))
    gross = [rates[selection[0]], rates[selection[1]], equal, rates["REF"]]
    return {**output, "issue": "", "gross": [str(n) for n in gross]}


def sign_test(edges: list[int], ready: bool | None) -> dict[str, Any]:
    wins = sum(x > 0 for x in edges)
    losses = sum(x < 0 for x in edges)
    n = wins + losses
    numerator = sum(comb(n, i) for i in range(wins, n + 1))
    denominator = 1 << n
    within = numerator * 40 <= denominator
    if ready is None:
        status = "reference"
    elif not ready:
        status = "short"
    elif sum(edges) <= 0:
        status = "failed"
    elif not within:
        status = "weak"
    else:
        status = "met"
    return dict(
        wins=wins,
        ties=len(edges) - n,
        edge=str(sum(edges)),
        tail=str(numerator),
        space=str(denominator),
        within=within,
        status=status,
    )


def _line(raw: list[int]) -> dict[str, str]:
    level = peak = loss = 0
    for value in raw:
        level += value - COST
        peak = max(level, peak)
        loss = max(loss, peak - level)
    return dict(
        gross=str(sum(raw)), net=str(level), stress=str(level - COST * len(raw)), fall=str(loss)
    )


def stats(rows: list[dict[str, Any]], ready: bool | None = None) -> dict[str, Any]:
    ok = [r for r in rows if r["gross"] is not None]
    columns = [[int(r["gross"][i]) for r in ok] for i in range(4)]
    checks = [
        sign_test([a - b for a, b in zip(v, columns[3], strict=True)], ready) for v in columns[:2]
    ]
    return dict(groups=len(rows), valid=len(ok), lines=[_line(v) for v in columns], checks=checks)


def review(book: Book) -> dict[str, Any]:
    stages = []
    for label, begin, end in RANGES:
        sessions = days(begin, end)
        rows = [observe(book, triple) for triple in _triples(sessions)]
        quarters = []
        ready = None
        if label == "reserved":
            for i in range(4):
                part = [r for r in rows if (date.fromisoformat(r["days"][0]).month - 1) // 3 == i]
                quarters.append(stats(part))
            ready = (
                all(q["valid"] >= PER_QUARTER for q in quarters)
                and sum(q["valid"] for q in quarters) >= MINIMUM
            )
        stages.append(
            dict(
                stage=label,
                unused=[d.isoformat() for d in sessions[3 * len(rows) :]],
                rows=rows,
                quarters=quarters,
                all=stats(rows, ready),
            )
        )
    return dict(version=VERSION, names=list(NAMES), stages=stages)
