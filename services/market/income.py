"""Read a local income export or a user-transcribed disclosure, without creating research or accounting facts.

There is no source of time-of-day, application receipt/availability history,
authorization or revision provenance. Only the Chinese CSV specifies units. Never
merge reporting scopes, synthesize revisions or infer permission to use a model.
"""

import re
from datetime import date, datetime
from decimal import Decimal, localcontext
from operator import attrgetter
from time import sleep
from typing import Literal

from packages.contracts.local import IncomeReview, IncomeRow
from services.market.export_table import TableError, dated_symbol, read_table, table_fields
from services.market.instruments import SHANGHAI

# A review is transferred once for local filtering, without a server-side cache.
MAX_REPORTS = 2_000
# Compare every typed value except its input position, without serializing a second dict.
_IDENTITY = attrgetter(*(key for key in IncomeRow.model_fields if key != "line"))
_REQUIRED = {"ts_code", "end_date", "ann_date", "f_ann_date", "report_type"}
_VALUES = {"basic_eps", "diluted_eps", "n_income", "n_income_attr_p", "minority_gain"}
_ALLOWED = _REQUIRED | _VALUES | {"update_flag", "comp_type"}
_PARENT = "归属于母公司股东的净利润"
_PARENT_ALIASES = {"归母净利润", "归属于母公司所有者的净利润"}
_PUBLIC_COLUMNS = {
    "证券代码",
    "报告期",
    "实际公告日",
    "报表口径",
    "利润单位",
    "净利润",
    _PARENT,
    "少数股东损益",
    "每股收益单位",
    "基本每股收益",
    "稀释每股收益",
}
_SCOPES = {"合并累计": "1", "母公司累计": "6"}
_DAY = re.compile(r"[0-9]{4}(?:-[0-9]{2}-[0-9]{2}|[0-9]{4})")
_NUMBER = re.compile(r"-?[0-9]{1,20}(?:\.[0-9]{1,12})?")


def _date(text: str, today: date) -> date | None:
    if not text:
        return None
    if _DAY.fullmatch(text):
        try:
            value = date.fromisoformat(text)
        except ValueError:
            pass
        else:
            if value <= today:
                return value
    raise TableError("日期应为有效的 YYYYMMDD 或 YYYY-MM-DD，且不能晚于本机今日。")


def _amount(text: str) -> str | None:
    if not text:
        return None
    if not _NUMBER.fullmatch(text):
        raise TableError("数值须为普通十进制数，最多 20 位整数、12 位小数。留空表示缺项。")
    # Keep strings across the JSON boundary. Normalization makes e.g. 0.460
    # and 0.46 the same observation without ever passing through binary float.
    sign = "-" if text.startswith("-") else ""
    absolute = text.removeprefix("-")
    integer, _, fraction = absolute.partition(".")
    fixed = fraction.rstrip("0")
    integer = integer.lstrip("0")
    if not integer and not fixed:
        return "0"
    return sign + (integer or "0") + ("." + fixed if fixed else "")


def _entry(
    row: dict[str, str],
    line: int,
    today: date,
    *,
    profit_unit: Literal["元", "万元", "百万元", "亿元"] | None = None,
    eps_unit: Literal["元/股"] | None = None,
) -> IncomeRow:
    period = _date(row["end_date"], today)
    if period is None or (period.month, period.day) not in ((3, 31), (6, 30), (9, 30), (12, 31)):
        raise TableError("报告期必须是年报、半年报、一季报或三季报的期末日期。")
    announced, actual = _date(row["ann_date"], today), _date(row["f_ann_date"], today)
    if not (announced or actual) or any(d and d < period for d in (announced, actual)):
        raise TableError("至少保留一种公告日期，且不早于报告期。")
    if not re.fullmatch(r"[1-9]|1[0-2]", row["report_type"]):
        raise TableError("报告类型应为 1 至 12。")
    report = int(row["report_type"])
    if row.get("comp_type", "") not in ("", "1", "2", "3", "4", "7"):
        raise TableError("公司类型不在支持范围内。")
    if row.get("update_flag", "") not in ("", "0", "1"):
        raise TableError("更新标识应留空或填 0、1。")
    numbers = {name: _amount(row.get(name, "")) for name in _VALUES}
    if not any(value is not None for value in numbers.values()):
        raise TableError("每行至少保留一项每股收益或利润数据。")
    total, parent, minority = (numbers[k] for k in ("n_income", "n_income_attr_p", "minority_gain"))
    difference = None
    # Only consolidated scope. Residuals can reflect provider rounding. Never
    # repair an amount or assume a zero minority share when it is absent.
    if report <= 5 and total is not None and parent is not None and minority is not None:
        with localcontext() as context:
            context.prec = 40
            residual = Decimal(total) - Decimal(parent) - Decimal(minority)
        difference = format(residual, "f") if residual else "0"
    return IncomeRow(
        profit_unit=profit_unit,
        eps_unit=eps_unit,
        line=line,
        symbol=dated_symbol(row["ts_code"], actual or announced or period),
        period=period.isoformat(),
        announced=announced.isoformat() if announced else None,
        actual=actual.isoformat() if actual else None,
        report=report,
        industry=row.get("comp_type") or None,
        update=row.get("update_flag") or None,
        basic=numbers["basic_eps"],
        diluted=numbers["diluted_eps"],
        total=total,
        parent=parent,
        minority=minority,
        residual=difference,
    )


def _disclosure(row: dict[str, str], line: int, today: date) -> IncomeRow:
    """One explicit scope and unit per row. No guesses from the column order or magnitude."""
    scope = _SCOPES.get(row["报表口径"])
    if scope is None:
        raise TableError("报表口径限合并累计、母公司累计。不能混入单季或调整口径。")
    if not row["实际公告日"]:
        raise TableError("请按原文填写实际公告日。")
    if scope == "6" and (row[_PARENT] or row["少数股东损益"]):
        raise TableError("母公司累计行请留空归母净利润和少数股东损益。")
    money, eps = row["利润单位"], row["每股收益单位"]
    if money not in ("", "元", "万元", "百万元", "亿元") or (
        not money and (row["净利润"] or row[_PARENT] or row["少数股东损益"])
    ):
        raise TableError("填写利润时须标明人民币单位，限元、万元、百万元或亿元。")
    if eps not in ("", "元/股") or (not eps and (row["基本每股收益"] or row["稀释每股收益"])):
        raise TableError("填写每股收益时须标明元/股。")
    return _entry(
        {
            "ts_code": row["证券代码"],
            "end_date": row["报告期"],
            "ann_date": "",
            "f_ann_date": row["实际公告日"],
            "report_type": scope,
            "n_income": row["净利润"],
            "n_income_attr_p": row[_PARENT],
            "minority_gain": row["少数股东损益"],
            "basic_eps": row["基本每股收益"],
            "diluted_eps": row["稀释每股收益"],
        },
        line,
        today,
        profit_unit=money or None,
        eps_unit=eps or None,
    )


def review_income(data: bytes, *, today: date | None = None) -> IncomeReview:
    """Return every distinct record, including conflicting or restated reports."""
    today = today or datetime.now(SHANGHAI).date()
    is_json, fields, items = read_table(data)
    keys = set(fields)
    fields = [_PARENT if k in _PARENT_ALIASES else k for k in fields]
    public = not is_json and set(fields) == _PUBLIC_COLUMNS
    vendor = _REQUIRED <= keys <= _ALLOWED and bool(keys & _VALUES)
    if len(set(fields)) != len(fields) or not (public or vendor):
        raise TableError("请核对利润表模板的字段，移除索引、重复列和额外字段。")
    entries = []
    duplicates = 0
    seen = set()
    for n, values in enumerate(items, 1):
        if n > MAX_REPORTS:
            raise TableError("一次最多核对 2,000 条利润表记录。")
        if n % 128 == 0:
            sleep(0)
        line = n if is_json else n + 1
        try:
            row = table_fields(fields, values)
            item = _disclosure(row, line, today) if public else _entry(row, line, today)
        except TableError as exc:
            prefix = f"第 {line} 条" if is_json else f"第 {line} 行"
            raise TableError(f"{prefix} · {exc}") from None
        identity = _IDENTITY(item)
        if identity in seen:
            duplicates += 1
            continue
        seen.add(identity)
        entries.append(item)
    if not entries:
        raise TableError("文件里没有可核对的利润表记录。")
    return IncomeReview(
        format="disclosure" if public else "json" if is_json else "csv",
        duplicates=duplicates,
        entries=entries,
    )
