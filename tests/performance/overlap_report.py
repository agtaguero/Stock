"""Write a self-contained view of coverage counts. No quote, symbol or path is embedded."""

import json
from pathlib import Path


def write_view(result: dict, destination: Path) -> None:
    # Call only with the in-memory result of source_comparison.compare. Remain
    # deliberately separate from the raw observations and first-arrival metadata.
    joint = result["overlap"]
    products = {item["product"]: item for item in result["products"]}
    left, right = products[joint["left"]], products[joint["right"]]
    rows = []
    for pair, a, b in zip(joint["slices"], left["slices"], right["slices"], strict=True):
        rows.append(
            [
                pair["day"],
                pair["phase"],
                pair["both"],
                pair["left_only"],
                pair["right_only"],
                pair["neither"],
                a["missing_checks"],
                b["missing_checks"],
                int(not a["file_present"]),
                int(not b["file_present"]),
            ]
        )
    upstreams = [(x["upstream"] or "unknown").casefold() for x in (left, right)]
    data = {
        "synthetic": result.get("synthetic", False),
        "purpose": result["purpose"],
        "basis": result["basis"],
        "left": left["product"],
        "right": right["product"],
        "upstream": "unknown"
        if any(u in ("unknown", "unverified") for u in upstreams)
        else ("same" if upstreams[0] == upstreams[1] else "different"),
        "rows": rows,
    }
    if "gaps" in joint["slices"][0]:
        data["gaps"] = [s["gaps"] for s in joint["slices"]]
    if "trades" in joint:
        data["trades"] = [s["trades"] for s in joint["slices"]]
    template = Path(__file__).with_suffix(".html").read_text(encoding="utf-8")
    encoded = json.dumps(data, ensure_ascii=True, separators=(",", ":")).replace("<", r"\u003c")
    if template.count("__PAIR_DATA__") != 1:
        raise ValueError("缺少核对页模板")
    page = template.replace("__PAIR_DATA__", encoded)
    with destination.open("x", encoding="utf-8") as file:
        file.write(page)
