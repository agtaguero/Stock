"""Compare a pinned reader and the current one, alternating order within one process."""

import json
import statistics
import time
from collections.abc import Callable
from datetime import date, timedelta

from services.market.income import review_income

SOURCES = ("common", "vendor", "varied", "json")
TODAY = date(2026, 12, 29)


def fixture(kind: str, n: int = 2000) -> bytes:
    if kind not in SOURCES or not 1 <= n <= 2000:
        raise ValueError("invalid statement fixture")
    chinese = kind in ("common", "varied")
    header = (
        "证券代码,报告期,实际公告日,报表口径,利润单位,净利润,归属于母公司股东的净利润,少数股东损益,每股收益单位,基本每股收益,稀释每股收益"
        if chinese
        else "ts_code,end_date,ann_date,f_ann_date,report_type,n_income,n_income_attr_p,minority_gain,basic_eps,diluted_eps"
    )
    lines = []
    for i in range(n):
        x = str(300000 + i) + ".SZ"
        parent = str(1234000 + i)
        total = str(1500000 + i)
        minority = "266000"
        stamp = "20250428"
        eps = ["0.91", "0.90"]
        currency = "元"
        if kind in ("varied", "json"):
            currency = ["元", "万元", "百万元", "亿元"][i % 4]
            amount = (i + 1) * 3711501
            parent = ("-" if i % 3 == 1 else "") + str(amount) + ".000007123400"
            total = str(amount + 266000) + ".010000"
            minority = "-0.0000" if i % 5 == 0 else minority
            first = i % 9
            stamp = (date(2025, 1, 1) + timedelta(days=(i * 133) % 701)).isoformat()
            eps = [str(first) + ".00010101010", str(first) + ".0000" if i % 6 else ""]
        common = [x, "20241231"]
        if chinese:
            lines.append(
                common + [stamp, "合并累计", currency, total, parent, minority, "元/股", *eps]
            )
        else:
            lines.append(common + ["", stamp, "1", total, parent, minority, *eps])
    if kind == "json":
        return json.dumps(
            dict(code=0, data=dict(fields=header.split(","), items=lines)), separators=(",", ":")
        ).encode()
    return (header + "\n" + "\n".join(",".join(row) for row in lines) + "\n").encode()


def compare(before: Callable, *, rounds: int = 12, n: int = 2000) -> dict:
    """Validate the full response outside the timed part, including types, units and line numbers."""
    if type(rounds) is not int or not 1 <= rounds <= 50:
        raise ValueError("invalid number of rounds")
    inputs = {k: fixture(k, n) for k in SOURCES}
    readers = {"before": before, "after": review_income}
    records = []
    references = {}

    def measure(name: str, key: str, record: bool):
        start = time.process_time_ns()
        t0 = time.perf_counter_ns()
        result = readers[name](inputs[key], today=TODAY)
        wall = time.perf_counter_ns() - t0
        cpu = time.process_time_ns() - start
        encoded = result.model_dump_json()
        if (
            len(result.entries) != n
            or result.duplicates != 0
            or references.setdefault(key, encoded) != encoded
        ):
            raise ValueError("statement outputs differ")
        if record:
            records.append(
                dict(name=name, source=key, cpu_us=round(cpu / 1000), elapsed_us=round(wall / 1000))
            )

    for source in SOURCES:
        for reader in readers:
            measure(reader, source, False)
    for i in range(rounds):
        keys = SOURCES if i % 2 else SOURCES[::-1]
        order = tuple(readers)
        if i % 2:
            order = order[::-1]
        for source in keys:
            for reader in order + order[::-1]:
                measure(reader, source, True)
    return dict(rows=n, bytes={k: len(v) for k, v in inputs.items()}, trials=records)


def timings(replay: dict) -> dict:
    return {
        k: {
            name: statistics.median(
                row["cpu_us"]
                for row in replay["trials"]
                if row["name"] == name and row["source"] == k
            )
            for name in ("before", "after")
        }
        for k in SOURCES
    }
