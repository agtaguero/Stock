"""Fixed-scope delayed follow-up simulator. Only anonymous, settled test sessions.

One synthetic instrument, one sealed order revision per day. Never read a user
directory, fetch quotes, authorize a trade, infer delivery from acceptance, or
substitute simulated fills for personal records. All money is integer fen.
"""

import re
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal, cast

from services.following.delay import Confirmation
from services.market.instruments import SHANGHAI, is_session, next_session

from .p2_cases import CAPITALS, TARGET_BP, clock, observation
from .p2_execution import Evidence, Position, Print, Scenario, Side, Status, lots_for, simulate

PLANS = (
    "series,id,revision,day,side,limit_fen,low_fen,high_fen,close_fen,stop_s,stop_reason,"
    "phone_s,phone_known_s,email_s,email_known_s,observations"
)
PRINTS = "series,id,revision,day,seq,event_s,known_s,price_fen,volume,status,evidence"
CHANNELS = ("both", "phone", "email")
WAITS = (0, 1, 5, 15, 30)
OUTCOMES = (
    "failed",
    "unconfirmed",
    "expired",
    "no_position",
    "no_cash",
    "unfilled",
    "partial",
    "complete",
    "no_source_order",
)
type Channel = Literal["both", "phone", "email"]


@dataclass(frozen=True, slots=True)
class Receipt:
    # None / None = no evidence. None / known = proven terminal failure.
    delivered: int | None
    known: int | None


@dataclass(frozen=True, slots=True)
class Plan:
    key: str
    revision: int
    day: date
    side: Side
    limit: int
    band: tuple[int, int]
    close: int | None
    stop: int
    stop_reason: str
    phone: Receipt
    email: Receipt
    tape: tuple[Print, ...]


@dataclass(frozen=True, slots=True)
class Activation:
    reason: str
    via: str | None = None
    ready: int | None = None


def _num(value: str, minimum: int, maximum: int) -> int:
    if not re.fullmatch(r"0|[1-9][0-9]{0,8}", value) or not minimum <= int(value) <= maximum:
        raise ValueError("整数格式或范围不符")
    return int(value)


def _table(raw: bytes, header: str, limit: int) -> list[list[str]]:
    if type(raw) is not bytes or len(raw) > 262_144:
        raise ValueError("每张表限 256 KiB")
    try:
        s = raw.removeprefix(b"\xef\xbb\xbf").decode("ascii").replace("\r\n", "\n")
    except UnicodeDecodeError:
        raise ValueError("表内只可填模板规定的半角文字、日期与数字") from None
    if not re.fullmatch(r"[a-zA-Z0-9_,\n-]+", s):
        raise ValueError("出现模板外字符")
    fields = s.removesuffix("\n").split("\n")
    if fields[0] != header or len(fields) > limit + 1:
        raise ValueError("核对列名、顺序和记录数")
    width = len(header.split(","))
    rows = [item.split(",") for item in fields[1:]]
    if any(len(r) != width for r in rows):
        raise ValueError("列数不符或有空行")
    return rows


def _receipt(value: str, learned: str) -> Receipt:
    if value == "unknown" and not learned:
        return Receipt(None, None)
    known = _num(learned, 0, 48_600)
    if value == "failed":
        return Receipt(None, known)
    return Receipt(_num(value, 0, known), known)


def _parse_day(iso: str) -> date:
    try:
        day = date.fromisoformat(iso)
        if iso == day.isoformat() and is_session(day) and day > date(2025, 1, 2):
            return day
    except ValueError:
        pass
    raise ValueError("需有前一日可封存的日历内开市日")


def read_cohort(plans: bytes, prints: bytes) -> tuple[Plan, ...]:
    """Parse both files as a unit. A missing tape must never look like zero fills."""
    rows = _table(plans, PLANS, 120)
    tape = _table(prints, PRINTS, 3_000)
    if not rows or not re.fullmatch(r"S[0-9]{3}", rows[0][0]):
        raise ValueError("计划为空或缺少匿名组号")
    parsed: list[Plan] = []
    cursor = 0
    seen = set()
    for row in rows:
        series, key, revision, stamp, side, price, lo, hi, close, stop, end, a, b, c, d, size = row
        day = _parse_day(stamp)
        if not re.fullmatch(r"P[0-9]{3}", key) or key in seen or series != rows[0][0]:
            raise ValueError("计划号无效、重复或组号不一致")
        if parsed and day <= parsed[-1].day:
            raise ValueError("请按开市日递增，每日仅保留一份有效计划")
        if side not in ("buy", "sell") or end not in ("expiry", "cancel", "revision"):
            raise ValueError("方向或截止原因不明")
        seen.add(key)
        lower = _num(lo, 10, 1_000_000)
        upper = _num(hi, lower, 1_000_000)
        items: list[Print] = []
        for n in range(1, _num(size, 0, 25) + 1):
            if cursor >= len(tape) or tape[cursor][:5] != [*row[:4], str(n)]:
                raise ValueError("逐笔组号、计划、修订、日期、序号或条数不符")
            event, received, raw, volume, status, kind = tape[cursor][5:]
            cursor += 1
            when = _num(event, 0, 7_200)
            known = _num(received, when, 7_200)
            if items and items[-1].matched > clock(day, known):
                raise ValueError("逐笔须按当时可用顺序排列")
            items.append(
                observation(
                    day,
                    n,
                    when,
                    _num(raw, 1, 1_000_000),
                    _num(volume, 0, 100_000_000),
                    delay=known - when,
                    status=cast(Status, status),
                    evidence=cast(Evidence, kind),
                )
            )
        parsed.append(
            Plan(
                key,
                _num(revision, 1, 99),
                day,
                cast(Side, side),
                _num(price, lower, upper),
                (lower, upper),
                _num(close, lower, upper) if close else None,
                _num(stop, 1, 7_200),
                end,
                _receipt(a, b),
                _receipt(c, d),
                tuple(items),
            )
        )
    if cursor != len(tape):
        raise ValueError("存在未归属的逐笔记录")
    return tuple(parsed)


def activate(plan: Plan, minutes: int, channel: Channel) -> Activation:
    """A receipt may only unlock *its own* wait time once its proof is available."""
    if type(minutes) is not int or minutes not in WAITS or channel not in CHANNELS:
        raise ValueError("请选择规定的等待档与渠道")
    if not minutes:
        return Activation("ready", "team", 0)
    selected = {
        name: receipt
        for name, receipt in (("phone", plan.phone), ("email", plan.email))
        if channel in ("both", name)
    }
    known = {
        name: receipt
        for name, receipt in selected.items()
        if receipt.known is not None and receipt.known < plan.stop
    }
    usable = {
        name: Confirmation(receipt.delivered, receipt.known).ready(minutes)
        for name, receipt in known.items()
        if receipt.delivered is not None and receipt.known is not None
    }
    if not usable:
        return Activation("failed" if len(known) == len(selected) else "unconfirmed")
    ready = min(usable.values())
    winners = [name for name, value in usable.items() if value == ready]
    return Activation(
        "expired" if ready >= plan.stop else "ready",
        "both" if len(winners) > 1 else winners[0],
        ready,
    )


def _previous(day: date) -> date:
    day -= timedelta(days=1)
    while not is_session(day):
        day -= timedelta(days=1)
    return day


def _advance(
    wallet: Position,
    plan: Plan,
    capital: int,
    activation: Activation,
    *,
    buy_ceiling: int | None = None,
) -> tuple[dict, Position]:
    while wallet.day < plan.day:
        wallet = wallet.roll(next_session(wallet.day))
    if wallet.day != plan.day:
        raise ValueError("不能倒序记账")
    status = activation.reason
    count = None
    result = None
    if buy_ceiling is not None and (
        plan.side != "buy"
        or status != "ready"
        or type(buy_ceiling) is not int
        or buy_ceiling < 0
        or buy_ceiling % 100
    ):
        raise ValueError("买前检查只接受可申请的整手股数")
    if status == "ready":
        if activation.ready is None:
            raise ValueError("缺起算时间")
        if plan.side == "buy":
            budget = min(wallet.cash_fen, capital * 100 * TARGET_BP // 10_000)
            count = lots_for(budget, plan.limit)
            if buy_ceiling is not None and count:
                if buy_ceiling == 0:
                    status = "blocked"
                count = min(count, buy_ceiling)
        else:
            count = wallet.sellable
        if not count:
            if status != "blocked":
                status = "no_position" if plan.side == "sell" else "no_cash"
        else:
            order = Scenario(
                plan.side,
                count,
                plan.limit,
                plan.band,
                1,
                datetime.combine(_previous(plan.day), time(15, 20), SHANGHAI),
                clock(plan.day, -1),
                clock(plan.day, activation.ready),
                clock(plan.day, plan.stop),
                True,
            )
            result = simulate(wallet, order, plan.tape)
            wallet = result.end
            status = result.reason
    mark = wallet.value(plan.close) if plan.close else None if wallet.shares else wallet.cash_fen
    return {
        "id": plan.key,
        "status": status,
        "via": activation.via,
        "start": activation.ready,
        "ordered": count if count else None,
        "filled": result.filled if result else None,
        "cancelled": result.cancelled if result else None,
        "notional": result.notional_fen if result else None,
        "fees": result.fees_fen if result else None,
        "cash": wallet.cash_fen,
        "held": wallet.shares,
        "sellable": wallet.sellable,
        "value": mark,
        "steps": [[s.reason, s.filled, s.price_fen, s.fee_fen] for s in result.steps if s.sequence]
        if result
        else [],
    }, wallet


def report(plans: tuple[Plan, ...], capital: int, minutes: int, channel: Channel) -> dict:
    """Complete trial only. The explicit no-proof policy is to keep balances unchanged."""
    if type(capital) is not int or capital not in CAPITALS or not plans:
        raise ValueError("请选择固定本金并提供完整试算")
    rows = []
    wallet = Position(plans[0].day, capital * 100)
    original = wallet
    groups: dict[str, Counter[str]] = {side: Counter() for side in ("all", "buy", "sell")}
    charged = 0
    seen: set[str] = set()
    for p in plans:
        if p.key in seen or (rows and p.day <= wallet.day):
            raise ValueError("不能重复计划或跳回历史")
        seen.add(p.key)
        start = activate(p, minutes, channel)
        if minutes:
            # The alert describes an effective team order. If the team could
            # not submit, even a filled-in pair of clocks cannot unlock it.
            team, original = _advance(original, p, capital, Activation("ready", "team", 0))
            if team["ordered"] is None:
                start = Activation("no_source_order")
        row, wallet = _advance(wallet, p, capital, start)
        rows.append(row)
        charged += row["fees"] or 0
        for scope in ("all", p.side):
            groups[scope][row["status"]] += 1
    return {
        "rows": rows,
        "fees": charged,
        "final": rows[-1]["value"],
        "counts": {key: [count[k] for k in OUTCOMES] for key, count in groups.items()},
    }
