"""Verify paired raw records from the same runner. No estimate across machines."""

import argparse
import json
import re
from pathlib import Path
from statistics import median

FIELDS = ("load", "welcome", "search", "total", "quote", "through", "dcl", "content")
SIZES = ("entry", "scripts", "styles", "asar")
PAIRS = 24


def _check(ok: bool):
    if not ok:
        raise ValueError("首屏记录不满足配对协议")


def _integer(n, top: int) -> bool:
    return type(n) is int and 0 < n <= top


def _sample(data: list[int]) -> dict:
    n = len(data)
    values = sorted(data)
    return {"median": median(values), "p95": values[(95 * n - 1) // 100], "max": values[-1]}


def analyze(rows: list[dict]) -> dict:
    _check(len(rows) == 2 * (PAIRS + 1) + 2 and all(type(row) is dict for row in rows))
    header = rows[0]
    _check(
        set(header) == {"kind", "commit", "pairs", "a", "b"}
        and header["kind"] == "header"
        and type(header["commit"]) is str
        and re.fullmatch("[a-f0-9]{40}", header["commit"]) is not None
        and _integer(header["pairs"], PAIRS)
        and header["pairs"] == PAIRS
        and rows[-1] == {"kind": "end", "pairs": PAIRS}
        and type(rows[-1]["pairs"]) is int
    )
    for arm in ("a", "b"):
        sizes = header[arm]
        _check(
            type(sizes) is dict
            and set(sizes) == set(SIZES)
            and all(_integer(size, 32_000_000) for size in sizes.values())
        )
        _check(sizes["entry"] <= sizes["scripts"])
    _check(header["a"]["styles"] == header["b"]["styles"])
    _check(all(header["a"][k] > header["b"][k] for k in ("entry", "scripts")))
    samples = []
    for index in range(PAIRS + 1):
        duo = {}
        order = "ab" if not index or index % 4 in (0, 1) else "ba"
        for offset, arm in enumerate(order):
            row = rows[1 + index * 2 + offset]
            _check(set(row) == {"kind", "pair", "arm", *FIELDS})
            _check(
                row["kind"] == ("launch" if index else "init")
                and type(row["pair"]) is int
                and row["pair"] == index
                and row["arm"] == arm
            )
            for k in FIELDS:
                if k == "content" and row[k] is None:
                    continue
                _check(_integer(row[k], 120_000_000))
            _check(row["total"] == sum(row[k] for k in ("load", "welcome", "search")))
            _check(row["through"] >= row["total"] + row["quote"] and row["dcl"] <= row["total"])
            duo[arm] = row
        samples.append(duo)
    metrics = {}
    for field in FIELDS:
        pairs = [
            (p["a"][field], p["b"][field])
            for p in samples[1:]
            if p["a"][field] is not None and p["b"][field] is not None
        ]
        if not pairs:
            metrics[field] = {"n": 0}
            continue
        deltas = [b - a for a, b in pairs]
        metrics[field] = dict(
            n=len(pairs),
            faster=sum(d < 0 for d in deltas),
            equal=deltas.count(0),
            delta=median(deltas),
            a=_sample([a for a, _ in pairs]),
            b=_sample([b for _, b in pairs]),
        )
    return {
        "sizes": {k: header[k] for k in ("a", "b")},
        "first": samples[0],
        "microseconds": metrics,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    rows = [json.loads(line) for line in parser.parse_args().path.read_text().splitlines()]
    print(json.dumps(analyze(rows), allow_nan=False, indent=2))


if __name__ == "__main__":
    main()
