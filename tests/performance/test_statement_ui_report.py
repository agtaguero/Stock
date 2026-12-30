import csv
import io
import json

import pytest

from . import statement_ui_report as report
from .test_statement_ui import captures


def save(root, change=None):
    for k, block in enumerate(report.BLOCKS):
        directory = root / block
        directory.mkdir()
        for n, name in enumerate(report.ROUNDS):
            last = (k, n) == (1, 7)
            step = 3000 if n >= 4 and not (last and change == "pace") else 0
            rows = captures(last and change == "trial", step)
            pair = next(r for r in rows if r["kind"] == "pair")
            diff = n + (8 * k if not (last and change == "copy") else 0)
            pair["total"] += diff
            pair["clear"] += diff
            summary = report.analyze(rows)
            if last and change == "stored":
                summary["active_ms"]["p95"] += 1
            if last and change == "discard":
                rows.pop()
            (directory / (name + ".json")).write_text(json.dumps(summary))
            (directory / (name + ".jsonl")).write_text("".join(json.dumps(r) + "\n" for r in rows))


def test_each_pair_and_sample_keeps_its_own_round(tmp_path):
    save(tmp_path)
    f = io.StringIO()
    result = report.export(tmp_path, f)
    rows = list(csv.DictReader(io.StringIO(f.getvalue())))
    assert len(rows) == len({(r["block"], r["run"], r["pair"]) for r in rows}) == 3840
    assert [r["csv_row"] for r in rows[:4]] == ["2", "1001", "1501", "2001"]
    assert sum(bool(r["visible_pssKiB"]) for r in rows) == 384
    assert all(bool(r["cleared_heapKiB"]) == (int(r["pair"]) % 10 == 0) for r in rows)
    assert all(int(r["total_ms"]) == int(r["observer_ms"]) + int(r["active_ms"]) for r in rows)
    assert result["visible"]["a1"]["active_ms"]["max"] == 560
    assert result["visible-repeat"]["b4"]["active_ms"]["max"] == 575
    assert rows[-1]["version"] == "P1.7" and rows[0]["version"] == "P1.6"


@pytest.mark.parametrize("change", ["copy", "trial", "pace", "stored", "discard"])
def test_second_group_is_checked_before_writing_any_rows(tmp_path, change):
    save(tmp_path, change)
    f = io.StringIO()
    with pytest.raises(ValueError):
        report.export(tmp_path, f)
    assert not f.getvalue()
