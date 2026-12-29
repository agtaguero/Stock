"""Compare optional vendor fields with the close and reference price in the same row."""

import re

_DECIMAL = re.compile(r"([-+−]?)([0-9]{1,18})(?:\.([0-9]{1,12}))?")
_ISSUES = {
    "reference": "有涨跌数据但缺文件前收，无法核对",
    "amount": "涨跌额与本行收盘、前收不符",
    "percent": "涨跌幅与重算结果不符",
    "invalid": "涨跌数据格式无法核对",
}


def _ratio(value: str) -> tuple[int, int] | None:
    match = _DECIMAL.fullmatch(value)
    if match is None:
        return None
    sign, whole, digits = match.groups("")
    numerator = int(whole + digits)
    return (-numerator if sign in ("-", "−") else numerator, 10 ** len(digits))


def _rounded(numerator: int, denominator: int) -> int:
    # Match the desktop's two decimal places, including negative half-way cases.
    magnitude = (abs(numerator) + denominator // 2) // denominator
    return -magnitude if numerator < 0 else magnitude


class ReportedChanges:
    """Report by source record before deduplication. Never persist optional raw text."""

    def __init__(self) -> None:
        self._issues: dict[str, tuple[int, int]] = {}

    def _note(self, reason: str, record: int) -> None:
        count, first = self._issues.get(reason, (0, record))
        self._issues[reason] = (count + 1, first)

    def check(
        self, record: int, row: dict[str, str], close_fen: int, reference_fen: int | None
    ) -> None:
        change = row.get("change")
        rate = row.get("pct_chg") or row.get("pctChg")
        if not (change or rate):
            return
        if reference_fen is None:
            self._note("reference", record)
            return
        delta = close_fen - reference_fen
        invalid = False
        if change:
            amount = _ratio(change)
            if amount is None:
                invalid = True
            elif amount[0] * 100 != delta * amount[1]:
                self._note("amount", record)
        if rate:
            # The BaoStock documentation prints a long dash before negative numbers.
            if "pctChg" in row and rate.startswith("—"):
                rate = "-" + rate[1:]
            percent = _ratio(rate)
            if percent is None:
                invalid = True
            elif _rounded(percent[0] * 100, percent[1]) != _rounded(delta * 10000, reference_fen):
                self._note("percent", record)
        if invalid:
            self._note("invalid", record)

    def warnings(self) -> tuple[str, ...]:
        return tuple(
            f"{count} 条{_ISSUES[reason]}，首处为数据第 {first} 条。"
            for reason, (count, first) in self._issues.items()
        )
