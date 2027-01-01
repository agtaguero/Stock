"""Keep the 1.0.0 assignment rows visible as six uninterrupted Markdown tables."""

import re
from collections import Counter
from pathlib import Path

INDEX = Path(__file__).resolve().parents[2] / "docs" / "acceptance-map-1.0.0.md"


def test_acceptance_map_keeps_each_assignment_in_its_stage_table() -> None:
    page = INDEX.read_text(encoding="utf-8")
    sections = re.split(r"^## ", page, flags=re.MULTILINE)
    expected = {
        f"{stage}.{case}"
        for stage, count in enumerate((4, 5, 6, 7, 9, 5))
        for case in range(1, count + 1)
    }
    for prefix, count in (("M", 12), ("AI", 16), ("UI", 32)):
        expected.update(f"{prefix}{n:02}" for n in range(1, count + 1))
    found: list[str] = []
    for stage, count in enumerate((19, 19, 21, 12, 13, 12)):
        (section,) = [s for s in sections if s.split(maxsplit=1)[0] == f"P{stage}"]
        header = "| 原编号 | 主责 | 复核 | 本项要提供的证据 |\n| --- | --- | --- | --- |\n"
        assert section.count(header) == 1
        rows = section.split(header)[1].split("\n\n")[0].splitlines()
        assert len(rows) == count, f"P{stage} table is interrupted or missing an assignment"
        for row in rows:
            assert row.startswith("| [") and row.endswith(" |") and row.count("|") == 5
            label = row.split("]", 1)[0].removeprefix("| [")
            if "." in label:
                assert label.startswith(f"{stage}.")
            found.append(label)
    assert Counter(found) == Counter(expected)
