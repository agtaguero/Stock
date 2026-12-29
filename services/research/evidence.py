"""Local point-in-time checks for the A-team rehearsal. No model prompt is built."""

import json
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Literal

from packages.contracts.research import ResearchJob, ResearchReport
from services.market.fixture import BY_SYMBOL
from services.market.fundamentals import Report, quarterly
from services.market.instruments import SHANGHAI

FIXTURE = Path(__file__).with_name("disclosures.json")
TOOL = "本地财报复算 v1"
MODEL = "离线固定回执 v1"


@dataclass(frozen=True)
class Evidence:
    source: str
    symbol: str
    period: str
    field: str
    unit: str
    value: int
    revision: int
    available: datetime

    def verify(self, claim: "Evidence", cutoff: datetime) -> None:
        if (
            self != claim
            or type(claim.value) is not int
            or type(claim.revision) is not int
            or self.available > cutoff
        ):
            raise ValueError("证据的标的、来源、期间、字段、单位、数值、版本或时点不匹配")


@dataclass(frozen=True)
class Delivery:
    event_id: str
    replaces: str | None
    at: datetime
    report: Report

    @property
    def evidence(self) -> Evidence:
        r = self.report
        if r.value_fen is None or not r.verified_history:
            raise ValueError("缺少原始财务依据")
        return Evidence(
            r.source,
            r.instrument_id,
            r.report_date.isoformat(),
            r.field,
            "分",
            r.value_fen,
            r.revision,
            r.timing.available_at,
        )


def read_feed() -> tuple[Delivery, ...]:
    """Refuse inconsistent versions, replay order or relaxed fixture rights."""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    catalogue = data["catalogue"]
    facts = [r for r in quarterly(BY_SYMBOL["DEMO05"]) if r.field == "归母净利润"]
    if (
        type(data["schema"]) is not int
        or data["schema"] != 1
        or data["source"] != "fixture"
        or data["purpose"] != "offline-replay"
        or catalogue.keys()
        != {"eventId", "publishedDate", "received", "available", "allow", "body", "model_input"}
        or catalogue["eventId"] != "fixture/DEMO05/20261228/meeting/1"
        or catalogue["publishedDate"] != "2026-12-28"
        or catalogue["received"] != "2026-12-29 09:30:03"
        or catalogue["available"] != "2026-12-29 09:30:05"
        or catalogue["body"] is not False
        or catalogue["model_input"] is not False
        or not isinstance(catalogue["allow"], list)
        or len(catalogue["allow"]) != 5
        or set(catalogue["allow"]) != {"title", "eventId", "publishedDate", "received", "available"}
        or data["dataset"] != "demo-20261229-v3"
        or not isinstance(data["permissions"], dict)
        or any(type(value) is not bool for value in data["permissions"].values())
        or data["permissions"]
        != {
            "local_display": True,
            "local_calculation": True,
            "model_input": False,
            "redistribution_of_vendor_data": False,
            "execution": False,
        }
    ):
        raise ValueError("演练数据版本或许可不匹配")
    versions: dict[str, tuple[Report, str | None]] = {}
    previous = None
    for v, original in zip(data["versions"], facts, strict=True):
        r = Report.parse(v["report"])
        key = f"{r.source}/{r.instrument_id}/financial/{r.report_date}/{r.field}/{r.revision}"
        if (
            r != original
            or v["kind"] != "announcement"
            or v["eventId"] != key
            or v["replaces"] != previous
            or key in versions
        ):
            raise ValueError("公告版本或更正关系与本地依据冲突")
        versions[key] = (r, previous)
        previous = key
    feed: list[Delivery] = []
    for seq, row in enumerate(data["deliveries"], start=1):
        event = row["eventId"]
        r, parent = versions[event]
        at = datetime.fromisoformat(row["delivered_at"])
        if (
            type(row["sequence"]) is not int
            or row["sequence"] != seq
            or at.utcoffset() != r.timing.available_at.utcoffset()
            or not r.timing.visible(at)
            or (feed and at < feed[-1].at)
            or (parent and not any(d.event_id == parent for d in feed))
        ):
            raise ValueError("公告重放顺序或可见时间异常")
        feed.append(Delivery(event, parent, at, r))
    if [d.report.revision for d in feed] != [1, 1, 1, 2]:
        raise ValueError("需要原公告三次和更正一次")
    at = datetime.fromisoformat(catalogue["available"]).replace(tzinfo=SHANGHAI)
    if not feed[-2].at <= at <= feed[-1].at:
        raise ValueError("目录事件不在已冻结的复查时段")
    return tuple(feed)


def accept(
    plan: int, jobs: list[ResearchJob], delivery: Delivery
) -> Literal["initial", "duplicate", "review"]:
    # This seat has one mandate. An unauditable or out-of-scope fact cannot
    # take a slot even if it carries an existing identifier.
    r = delivery.report
    if (
        r.instrument_id != "DEMO05"
        or r.field != "归母净利润"
        or r.report_date.isoformat() != "2026-09-30"
        or r.source != "fixture"
        or not r.verified_history
        or r.value_fen is None
        or not r.timing.visible(delivery.at)
        or delivery.event_id
        != f"{r.source}/{r.instrument_id}/financial/{r.report_date}/{r.field}/{r.revision}"
    ):
        raise ValueError("超出研究范围或尚无可用财报")
    canonical = next(
        (
            row
            for row in quarterly(BY_SYMBOL[r.instrument_id])
            if row.key == r.key and row.revision == r.revision
        ),
        None,
    )
    if canonical != r:
        raise ValueError("同版公告与原始依据冲突")
    # The operation log counts every delivery. An event *version* can create only one job.
    if any(j.eventId == delivery.event_id for j in jobs):
        return "duplicate"
    parent = next((j for j in jobs if j.eventId == delivery.replaces), None)
    if (r.supersedes is not None) != bool(delivery.replaces) or (
        delivery.replaces
        and (not parent or not parent.report or parent.report.revision != r.supersedes)
    ):
        raise ValueError("更正必须关联已经核实的课题")
    kind = "review" if parent else "initial"
    jobs.append(
        ResearchJob(
            id=f"A-{plan}-{len(jobs) + 1}",
            topic=parent.topic if parent else f"A-{plan}",
            eventId=delivery.event_id,
            kind=kind,
            cutoff=delivery.at.isoformat(),
            stage="queued",
            attempts=0,
            request=None,
            report=None,
        )
    )
    return kind


def _wan(value_fen: int) -> str:
    amount = Decimal(value_fen) / 1_000_000
    return f"{amount:,.6f}".rstrip("0").rstrip(".")


def seal(job: ResearchJob, feed: tuple[Delivery, ...], confirmed: str) -> ResearchReport:
    """The sealed conclusion cites only facts visible at the job's frozen cutoff."""
    cutoff = datetime.fromisoformat(job.cutoff)
    event = next(d for d in feed if d.event_id == job.eventId)
    if not event.report.timing.visible(cutoff) or event.at > cutoff:
        raise ValueError("查询时刻尚未收到这条依据")
    fact = event.evidence
    # Independently locate the cited version in the market library.
    source = next(
        r
        for r in quarterly(BY_SYMBOL[fact.symbol])
        if r.key == event.report.key and r.revision == fact.revision
    )
    Delivery(job.eventId, event.replaces, event.at, source).evidence.verify(fact, cutoff)
    amount = _wan(fact.value)
    if event.replaces:
        parent = next(d for d in feed if d.event_id == event.replaces)
        before = parent.evidence
        if parent.at > cutoff or before.available > cutoff or parent.report.key != event.report.key:
            raise ValueError("更正无法追溯到原始报告")
        delta = fact.value - before.value
        change = (Decimal(abs(delta)) * 100 / abs(before.value)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        direction = "下调" if delta < 0 else "上调"
        conclusion = f"归母净利润由 {_wan(before.value)} 万元更正为 {amount} 万元，{direction} {_wan(abs(delta))} 万元（{change}%）。原判断需复核。"
        challenge = "更正只说明金额变化。缺少更正原因和现金流证据，不能据此判断经营趋势。"
        follow_up = "已核对两版金额。等待更正说明或下一份可核实财报。"
    else:
        conclusion = (
            f"青禾制造三季报披露归母净利润 {amount} 万元。先记录原值，后续按同一报告期复核。"
        )
        challenge = "缺少同期可比口径和现金流明细，尚不能判断盈利质量。"
        follow_up = "出现同一报告期的新版本时复查。"
    timing = source.timing
    return ResearchReport(
        symbol=fact.symbol,
        period=fact.period,
        field=fact.field,
        unit="分",
        valueFen=fact.value,
        revision=fact.revision,
        eventId=job.eventId,
        replaces=event.replaces,
        published=timing.published_at.isoformat(),
        acquired=timing.received_at.isoformat(),
        available=fact.available.isoformat(),
        cutoff=job.cutoff,
        conclusion=conclusion,
        challenge=challenge,
        followUp=follow_up,
        tool=TOOL,
        model=MODEL,
        confirmed=confirmed,
    )
