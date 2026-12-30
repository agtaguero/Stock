"""Consecutive check failures within one frozen plan. No inference about feed outages."""

from .market_sampling import CADENCE, Plan


class _Runs:
    """Track active runs per symbol. Unobserved rounds count for the whole eligible roster."""

    def __init__(self, roster: set[str], checks: int):
        self.roster = roster
        self.checks = checks
        self.bins = [0] * min(100, checks)
        self.active: dict[str, int] = {}
        self.affected: set[str] = set()
        self.points = self.episodes = self.leading = self.peak = 0
        self.first = self.length = self.ties = 0

    def _finish(self, start: int, end: int):
        length = end - start
        if length > self.length:
            self.length, self.first, self.ties = length, start, 1
        elif length == self.length:
            self.first = min(self.first, start)
            self.ties += 1

    def observe(self, index: int, failed: set[str] | None):
        if failed is None:
            failed = self.roster
        count = len(failed)
        self.points += count
        self.bins[index * len(self.bins) // self.checks] += count
        self.peak = max(self.peak, count)
        # A whole absent file must not cost checks * symbols.
        if count == len(self.roster) == len(self.active):
            return
        for symbol in self.active.keys() - failed:
            self._finish(self.active.pop(symbol), index)
        for symbol in failed:
            if symbol not in self.active:
                self.active[symbol] = index
                self.affected.add(symbol)
                self.episodes += 1
                if not index:
                    self.leading += 1

    def finish(self, plan: Plan, expected: int) -> dict:
        if self.points != expected or sum(self.bins) != expected:
            raise ValueError("连续缺口与双源覆盖计数不符")
        # At the right boundary, the earliest still-open interval is the longest open one.
        length, first, ties = self.length, self.first, self.ties
        if self.active:
            start = min(self.active.values())
            tail = plan.checks - start
            if tail >= length:
                ties = (ties if tail == length else 0) + sum(
                    s == start for s in self.active.values()
                )
                if tail > length:
                    length, first = tail, start
        longest = None
        if length:
            end = first + length
            longest = {
                "checks": length,
                "ties": ties,
                "first_index": first,
                "last_index": end - 1,
                "first": plan.at(first).isoformat(),
                "last": plan.at(end - 1).isoformat(),
                "next_qualified": plan.at(end).isoformat() if end < plan.checks else None,
                "span_seconds": (length - 1) * CADENCE[plan.purpose],
            }
        return {
            "points": self.points,
            "bins": self.bins.copy(),
            "episodes": self.episodes,
            "affected_symbols": len(self.affected),
            "max_simultaneous": self.peak,
            "open_at_start": self.leading,
            "open_at_end": len(self.active),
            "whole_window": sum(start == 0 for start in self.active.values()),
            "longest": longest,
        }


class CoverageRuns:
    """The intersection is over failures at matching (time, symbol), never whole-round totals."""

    def __init__(self, plan: Plan):
        self.plan = plan
        roster = set(plan.roster).difference(plan.independent_halts)
        self.left = _Runs(roster, plan.checks)
        self.right = _Runs(roster, plan.checks)
        self.neither = _Runs(roster, plan.checks)
        self.index = 0

    def observe(self, a: set[str] | None, b: set[str] | None) -> None:
        if self.index >= self.plan.checks:
            raise ValueError("超出计划检查次数")
        self.left.observe(self.index, a)
        self.right.observe(self.index, b)
        shared = b if a is None else a if b is None else a & b
        self.neither.observe(self.index, shared)
        self.index += 1

    def finish(self, counts: dict) -> dict:
        if self.index != self.plan.checks:
            raise ValueError("连续缺口缺少约定检查时刻")
        neither = counts["neither"]
        return {
            "checks": self.plan.checks,
            "cadence_seconds": CADENCE[self.plan.purpose],
            "eligible": len(self.left.roster),
            "left": self.left.finish(self.plan, neither + counts["right_only"]),
            "right": self.right.finish(self.plan, neither + counts["left_only"]),
            "neither": self.neither.finish(self.plan, neither),
        }
