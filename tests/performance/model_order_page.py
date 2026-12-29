"""Offline row-by-row review of the four matched TEST conditions."""

import argparse
import csv
from io import StringIO
from pathlib import Path

from services.research import model_protocol

from .model_order import CASES, directory
from .model_order_report import TASKS, collect, export
from .offline_page import with_data

_TEMPLATE = Path(__file__).with_name("model-order.html")


def render(folder: Path) -> str:
    # Reuse the CSV allowlist and its complete pairing checks. Never embed the input files,
    # model completions, error messages or a path supplied by the caller.
    panel = collect(folder)
    stream = StringIO(newline="")
    export(panel, stream)
    stream.seek(0)
    head, *rows = csv.reader(stream)
    if any(value[:1] in ("=", "-", "+", "@") for row in [head, *rows] for value in row):
        raise ValueError("unexpected CSV prefix")
    catalogues = [
        [[cell.label for cell in directory(filing, i)] for filing in model_protocol._FILINGS]
        for i in range(len(CASES))
    ]
    return with_data(
        _TEMPLATE,
        "__TRIALS__",
        dict(header=head, rows=rows, tasks=TASKS, catalogues=catalogues),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    page = render(args.folder)
    with args.output.open("x", encoding="utf-8") as out:
        out.write(page)
