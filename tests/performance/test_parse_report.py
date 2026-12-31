"""Published parser traces must agree with their fixed inputs and crossover order."""

import json
from statistics import median

import pytest

from .parse_report import FILENAMES, ROOT, results, summarize


def test_recompute_all_parser_measurements():
    for filename, report in results().items():
        rows = json.loads((ROOT / filename).read_bytes())["trials"]
        assert len(report) == 4
        for case, metrics in report.items():
            for unit, values in metrics.items():
                for reader, summary in values.items():
                    observed = [
                        row[unit] for row in rows if row["source"] == case and row["name"] == reader
                    ]
                    assert summary["count"] == len(observed) == 24
                    assert summary["median"] == median(observed)
                    assert summary["p95"] == sorted(observed)[22]
                    assert summary["p99"] == summary["max"] == max(observed)


@pytest.mark.parametrize("problem", ["type", "extra", "order", "partial", "bytes", "overflow"])
def test_reject_malformed_parser_measurements(problem):
    data = json.loads((ROOT / FILENAMES[0]).read_bytes())
    items = data["trials"]
    if problem == "type":
        items[0]["cpu_us"] = True
    elif problem == "extra":
        items[10]["extra"] = "private"
    elif problem == "order":
        items[18], items[19] = items[19], items[18]
    elif problem == "partial":
        items.pop()
    elif problem == "bytes":
        data["bytes"]["mixed"] += 1
    else:
        items[0]["elapsed_us"] = 2**55
    with pytest.raises(ValueError):
        summarize(data)
