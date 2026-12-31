"""Prepare the static R1 register. Never copy a return into its data."""

import argparse
import json
from datetime import date
from pathlib import Path

from services.quant.p2_blind import following, register

BASE = Path(__file__).resolve().parents[2]
ARCHIVE = BASE / "docs/evidence/p2/blind.json"


def render() -> str:
    # Read only identities and dates for the L006/L007 day-count cross-check.
    earlier = json.loads((BASE / "services/market/trial_v32.json").read_bytes())
    overlap = {}
    for row in earlier["samples"]:
        if row["id"] not in ("L006", "L007"):
            continue
        if row["id"] in overlap or row["name"] != "松云材料":
            raise ValueError("重叠样例身份发生变化")
        day = date.fromisoformat("2026-" + row["day"])
        overlap[row["id"]] = [d.isoformat() for d in following(day)]
    if len(set(overlap["L006"]) & set(overlap["L007"])) != 4:
        raise ValueError("重叠样例持有期不一致")
    return (
        json.dumps(
            {**register(), "overlap": overlap},
            ensure_ascii=False,
            indent=2,
            sort_keys=True,
            allow_nan=False,
        )
        + "\n"
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    args = p.parse_args()
    if ARCHIVE.is_symlink():
        raise ValueError("演练归档不得为符号链接")
    data = render().encode()
    if args.write:
        ARCHIVE.write_bytes(data)
    elif ARCHIVE.read_bytes() != data:
        raise ValueError("新盲样与交易日历不一致")
    print("已按开市日复核留出期进度与重叠日，未附带收益")
