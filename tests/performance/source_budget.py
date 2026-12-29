"""Offline capacity and price arithmetic for the archived P1 sourcing comparison.

No API client, stored quote, authorization decision or real trading-day credit.
Only the public limits in docs/market-sourcing-p1.md are defaults. All money is CNY.
"""

import argparse
import json
from dataclasses import asdict, dataclass


def ceiling(n: int, d: int) -> int:
    return (n + d - 1) // d


@dataclass(frozen=True)
class Sizing:
    symbols: int = 5_000
    sessions: int = 1_200
    bars_per_day: int = 240
    rows_per_call: int = 8_000
    calls_per_minute: int = 500
    calls_per_24h: int = 300_000
    # Optional *measured* values. No invented per-row sizes or "unlimited" quota.
    wire_bytes_per_row: int | None = None
    wire_bytes_per_day: int | None = None
    stored_bytes_per_row: int | None = None

    def __post_init__(self) -> None:
        if any(v is not None and (type(v) is not int or v < 1) for v in asdict(self).values()):
            raise ValueError("容量、频次和流量参数应为正整数")
        if self.wire_bytes_per_day and not self.wire_bytes_per_row:
            raise ValueError("按流量估算天数前须提供每行实测传输量")

    def project(self) -> dict[str, int | None]:
        per_symbol = self.sessions * self.bars_per_day
        total = self.symbols * per_symbol
        # A single request cannot use its spare capacity for a different instrument.
        calls = self.symbols * ceiling(per_symbol, self.rows_per_call)
        days_per_call = self.rows_per_call // self.bars_per_day
        by_session = self.symbols * ceiling(self.sessions, days_per_call) if days_per_call else None
        wire = total * self.wire_bytes_per_row if self.wire_bytes_per_row else None
        storage = total * self.stored_bytes_per_row if self.stored_bytes_per_row else None
        return {
            "rows": total,
            "increment_rows": self.symbols * self.bars_per_day,
            "min_calls": calls,
            "minutes_at_quota": ceiling(calls, self.calls_per_minute),
            "rolling_24h_quota_units": ceiling(calls, self.calls_per_24h),
            "whole_session_calls": by_session,
            "whole_session_minutes": ceiling(by_session, self.calls_per_minute)
            if by_session
            else None,
            "wire_bytes": wire,
            "wire_quota_days": ceiling(wire, self.wire_bytes_per_day)
            if wire and self.wire_bytes_per_day
            else None,
            "stored_bytes": storage,
            "stored_with_one_copy_bytes": 2 * storage if storage else None,
        }


def subtotal(
    months: int,
    *,
    announcements: bool = True,
    history: int | None = 2000,
    points_included: bool = False,
) -> int | None:
    """5000-point scenario only, not an offer. Unknown alternatives stay unknown."""
    if type(months) is not int or not 0 <= months <= 12:
        raise ValueError("只计算首年 0 到 12 个月")
    if history is None:
        return None
    if type(history) is not int or history < 0 or type(announcements) is not bool:
        raise ValueError("历史分钟按非负整数元测算")
    if type(points_included) is not bool or (points_included and not announcements):
        raise ValueError("只有附带积分已核实的公告情形才可扣去该档费用")
    return (0 if points_included else 500) + history + 1000 * int(announcements) + 200 * months


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for key, default in asdict(Sizing()).items():
        parser.add_argument("--" + key.replace("_", "-"), type=int, default=default)
    try:
        sizing = Sizing(**vars(parser.parse_args()))
    except ValueError as e:
        parser.error(str(e))
    result = {
        "assumptions": asdict(sizing),
        "capacity": sizing.project(),
        "archived_stock_snapshot_scenarios_cny": {
            "by_months": {n: subtotal(n) for n in range(13)},
            "if_announcement_points_confirmed": {
                n: subtotal(n, points_included=True) for n in range(13)
            },
            "full_year_without_announcement_index": subtotal(12, announcements=False),
            "alternative_history_quote": subtotal(0, history=None),
        },
        "approved": False,
        "trading_days_credited": 0,
    }
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
