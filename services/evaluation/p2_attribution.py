"""Read only committed term facts. The evaluation contains no appointment or trade API."""

from fractions import Fraction

from services.evaluation.p2_terms import BENCHMARK, Terms
from services.simulation.p2_month import CAPITAL


def _section(record: dict, initial: int, shares: int, hold: int, peak: int) -> dict:
    return dict(
        term=record["term"],
        model=record["model"],
        start=record["at"],
        through=record["at"],
        startFen=initial,
        endFen=initial,
        gainFen=0,
        inheritedShares=shares,
        inheritedFrozen=hold,
        feesFen=0,
        priorClosePeakFen=peak,
        closes=0,
    )


def statement(book: Terms) -> dict:
    records = book.records()
    terms: list[dict] = []
    calls: list[dict] = []
    days: list[dict] = []
    releases: list[dict] = []
    nav = peak = cash = CAPITAL
    shares = frozen = cost = 0
    worst = Fraction(0)
    worstDay: int | None = None
    for record in records:
        when, kind = record["at"], record["kind"]
        if not terms or kind == "appoint":
            terms.append(_section(record, nav, shares, frozen, peak))
        current = terms[-1]
        current["through"] = when
        if record["term"] != current["term"]:
            raise ValueError("席位与任期不符")
        if kind == "appoint":
            continue
        if kind == "hold":
            # The synthetic up-call is separate from the decision to keep a
            # position. Its five following sessions are not evidence of P&L.
            base = days[-1]
            prior = next(
                (c for c in calls if c["due"] > base["date"] and c["mergedInto"] is None), None
            )
            calls.append(
                dict(
                    author=record["term"],
                    issued=when,
                    action=record["action"],
                    on=base["date"],
                    due=record["due"],
                    basisFen=base["priceFen"],
                    finalFen=None,
                    correct=None,
                    ownerAtMaturity=None,
                    mergedInto=prior["author"] if prior else None,
                )
            )
            continue
        point = record["point"]
        if point["cancelled"]:
            if frozen != point["cancelled"] or point["frozenShares"] or shares != point["shares"]:
                raise ValueError("交接后取消数量或持仓错误")
            releases.append(dict(at=when, term=record["term"], cancelled=frozen, shares=shares))
        nav, shares, frozen = point["navFen"], point["shares"], point["frozenShares"]
        cash = point["cashFen"]
        current["feesFen"] += point["totalCostFen"] - cost
        cost = point["totalCostFen"]
        current["endFen"] = nav
        current["gainFen"] = nav - current["startFen"]
        if kind != "mark":
            continue
        # Only daily closes enter the continuous high-water calculation.
        # An intraday transfer mark can exceed the highest actual close.
        day = point["at"][:10]
        peak = max(peak, nav)
        dd = Fraction(peak - nav, peak)
        if dd > worst:
            worst = dd
            worstDay = point["day"]
        current["closes"] += 1
        days.append(
            dict(
                day=point["day"],
                date=day,
                term=record["term"],
                navFen=nav,
                priceFen=point["priceFen"],
                peakFen=peak,
                drawdownFen=peak - nav,
            )
        )
        for call in calls:
            if call["due"] == day and point["priceFen"] is not None:
                call.update(
                    finalFen=point["priceFen"],
                    ownerAtMaturity=record["term"],
                    correct=point["priceFen"] > call["basisFen"],
                )
    if (
        sum(t["gainFen"] for t in terms) != nav - CAPITAL
        or sum(t["feesFen"] for t in terms) != cost
        or sum(t["closes"] for t in terms) != len(days)
    ):
        raise ValueError("任期与连续账本不一致")
    return dict(
        progress=len(records),
        asOf=records[-1]["at"] if records else None,
        terms=terms,
        calls=calls,
        days=days,
        releases=releases,
        capitalFen=CAPITAL,
        navFen=nav,
        cashFen=cash,
        feesFen=cost,
        shares=shares,
        frozen=frozen,
        closePeakFen=peak,
        worstDay=worstDay,
        maxDrawdown=[worst.numerator, worst.denominator],
        benchmark=BENCHMARK,
        eligible=False,
        externalRequests=0,
        liveOrders=0,
    )
