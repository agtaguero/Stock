"""Create the self-contained two-round desktop comparison from verified traces only."""

import argparse
from pathlib import Path

from .inputs_p19 import TRIALS, report, require
from .offline_page import with_data

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19/performance"
TEMPLATE = Path(__file__).with_name("inputs-p19.html")


def load_trials(folder: Path) -> list[dict]:
    results = [report(folder / name) for name in ("batch1", "batch2")]
    hashes = {result[key]["sha256_jsonl"] for result in results for key in TRIALS}
    require(len(hashes) == len(TRIALS) * 2, "Repeated eight-hour trace")
    for group in results:
        for point in group.values():
            # The full summaries keep all long-interval positions. The page
            # carries the same counts with a bounded drilldown, not a full trace.
            for stage in ("normal_intervals_us", "restart_intervals_us"):
                record = point[stage]
                record["missing_count"] = len(record["missed"])
                record["missed"] = record["missed"][:12]
                record["long"] = sorted(record["long"], key=lambda r: -r[3])[:12]
    return results


def render(folder: Path = ROOT) -> str:
    return with_data(TEMPLATE, "__TRIALS__", load_trials(folder))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    text = render()
    output = ROOT.parent / "performance.html"
    if output.is_symlink() or output.resolve().parent != ROOT.parent:
        raise ValueError("不能替换其他文件")
    if args.write:
        output.write_text(text, encoding="utf-8")
    else:
        require(text.encode() == output.read_bytes(), "Stale offline report")
    print(output.name, len(text.encode()))
