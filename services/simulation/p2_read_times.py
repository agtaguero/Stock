"""Local review of reading times. A note does not create delivery evidence."""

from dataclasses import dataclass
from typing import Literal

from .p2_cohort import (
    CHANNELS,
    PLANS,
    WAITS,
    Activation,
    Channel,
    Plan,
    _advance,
    _num,
    _table,
    activate,
    read_cohort,
    report,
)
from .p2_execution import Position

VIEWS = "series,id,revision,day,phone_seen_s,phone_recorded_s,email_seen_s,email_recorded_s"
type Route = Literal["phone", "email"]


@dataclass(frozen=True, slots=True)
class Note:
    seen: int
    recorded: int

    def __post_init__(self):
        if (
            type(self.seen) is not int
            or type(self.recorded) is not int
            or not 0 <= self.seen <= self.recorded <= 48_600
        ):
            raise ValueError("请核对查看和记录的整秒")


@dataclass(frozen=True, slots=True)
class Viewed:
    plan: Plan
    phone: Note | None
    email: Note | None

    def __post_init__(self):
        for receipt, note in ((self.plan.phone, self.phone), (self.plan.email, self.email)):
            if note is None:
                continue
            if receipt.delivered is None and receipt.known is not None:
                raise ValueError("同路失败与查看记录冲突")
            if receipt.delivered is not None and note.seen < receipt.delivered:
                raise ValueError("查看不能早于同路送达")


def _note(seen: str, stamp: str) -> Note | None:
    if not (seen or stamp):
        return None
    first = _num(seen, 0, 48_600)
    return Note(first, _num(stamp, first, 48_600))


def read_views(plans: bytes, prints: bytes, views: bytes) -> tuple[Viewed, ...]:
    parsed = read_cohort(plans, prints)
    ids = _table(plans, PLANS, 120)
    notes = _table(views, VIEWS, 120)
    if len(notes) != len(ids):
        raise ValueError("每份计划对应一行手记，缺项留空")
    result = []
    for plan, key, row in zip(parsed, ids, notes, strict=True):
        if key[:4] != row[:4]:
            raise ValueError("手记与计划的组号、编号、修订或日期不符")
        result.append(Viewed(plan, _note(row[4], row[5]), _note(row[6], row[7])))
    return tuple(result)


def viewed_start(item: Viewed, wait: int, mode: Channel) -> tuple[Activation, str]:
    """Require an eligible route of its own. Never mix a read and another route's proof."""
    if type(wait) is not int or wait not in WAITS[1:] or mode not in CHANNELS:
        raise ValueError("请选择有效等待和渠道")
    p = item.plan
    base = activate(p, wait, mode)
    if base.reason != "ready":
        return Activation(base.reason), base.reason
    candidates: dict[str, int] = {}
    late = False
    routes: tuple[Route, Route] = ("phone", "email")
    for route in routes:
        note = item.phone if route == "phone" else item.email
        if mode not in (route, "both") or note is None:
            continue
        allowed = activate(p, wait, route)
        if allowed.reason != "ready" or allowed.ready is None:
            continue
        if note.recorded >= p.stop:
            late = True
            continue
        candidates[route] = max(allowed.ready, note.recorded)
    if not candidates:
        return (Activation("expired"), "late") if late else (Activation("unconfirmed"), "missing")
    first = min(candidates.values())
    winners = [key for key, value in candidates.items() if value == first]
    return Activation("ready", winners[0] if len(winners) == 1 else "both", first), "ready"


def _percentiles(values: list[int]) -> list[int] | None:
    if not values:
        return None
    ordered = sorted(values)
    return [len(ordered), ordered[(len(ordered) - 1) // 2], ordered[(95 * len(ordered) - 1) // 100]]


def timing(items: list[Viewed], channel: Route) -> dict:
    """Only effective source orders, never inferred or issued recipient orders."""
    if channel not in ("phone", "email"):
        raise ValueError("需单独核对渠道")
    arrival, evidence, seen, extra = [], [], [], []
    logged = failed = late = 0
    for item in items:
        p = item.plan
        proof = p.phone if channel == "phone" else p.email
        note = item.phone if channel == "phone" else item.email
        ok = note is not None and note.recorded < p.stop
        logged += int(ok)
        late += int(note is not None and not ok)
        if proof.known is None or proof.known >= p.stop:
            continue
        if proof.delivered is None:
            failed += 1
            continue
        arrival.append(proof.delivered)
        evidence.append(proof.known - proof.delivered)
        if note is not None and ok:
            seen.append(note.seen - proof.delivered)
            extra.append(note.recorded - note.seen)
    return dict(
        source=len(items),
        proofs=len(arrival),
        failed=failed,
        unknown=len(items) - len(arrival) - failed,
        recorded=logged,
        late=late,
        matched=len(seen),
        orphan=logged - len(seen),
        proofOnly=len(arrival) - len(seen),
        arrival=_percentiles(arrival),
        evidence=_percentiles(evidence),
        seen=_percentiles(seen),
        extra=_percentiles(extra),
    )


def summary(items: tuple[Viewed, ...], rows: list[dict], scope: str) -> dict:
    selected = [
        (p, row) for p, row in zip(items, rows, strict=True) if scope in ("all", p.plan.side)
    ]
    eligible = [v for v, row in selected if row["reason"] != "no_source_order"]
    hits = [
        (int((row["base"]["filled"] or 0) > 0), int((row["seen"]["filled"] or 0) > 0))
        for _, row in selected
    ]
    return dict(
        total=len(selected),
        base=sum(a for a, _ in hits),
        seen=sum(b for _, b in hits),
        gained=sum(a < b for a, b in hits),
        lost=sum(a > b for a, b in hits),
        starts=sum(r["reason"] == "ready" for _, r in selected),
        later=sum(
            r["reason"] == "ready" and r["seen"]["start"] > r["base"]["start"] for _, r in selected
        ),
        missing=sum(r["reason"] == "missing" for _, r in selected),
        late=sum(r["reason"] == "late" for _, r in selected),
        phone=timing(eligible, "phone"),
        email=timing(eligible, "email"),
    )


def trial(items: tuple[Viewed, ...], capital: int, wait: int, mode: Channel) -> dict:
    if type(wait) is not int or wait not in WAITS[1:] or mode not in CHANNELS:
        raise ValueError("请选择有效等待和渠道")
    source = report(tuple(v.plan for v in items), capital, wait, mode)
    wallet = Position(items[0].plan.day, capital * 100)
    rows = []
    charged = 0
    for v, base in zip(items, source["rows"], strict=True):
        if base["status"] == "no_source_order":
            start, reason = Activation("no_source_order"), "no_source_order"
        else:
            start, reason = viewed_start(v, wait, mode)
        seen, wallet = _advance(wallet, v.plan, capital, start)
        charged += seen["fees"] or 0
        rows.append(dict(base=base, seen=seen, reason=reason))
    return dict(
        rows=rows,
        fees=[source["fees"], charged],
        final=[source["final"], rows[-1]["seen"]["value"]],
        summary={name: summary(items, rows, name) for name in ("all", "buy", "sell")},
    )
