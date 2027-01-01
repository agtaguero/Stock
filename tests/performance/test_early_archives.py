"""Keep the early-start decision pinned to both complete A/B recordings."""

from hashlib import sha256
from pathlib import Path
from statistics import median

from .paired_launch import read_records
from .visible_launch import diagnose

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19"
PINS = (
    "d647570881b92b1a4f364b6d5ed32ce38f77469e61993346bf08736b1d7cbf6f",
    "e4829ebdf1264b8959f3534db5c29e5c76b05ab7edf4a489050576f943838294",
)


def tables() -> tuple[str, str]:
    times, differences = [], []
    for number, pin in enumerate(PINS, 1):
        path = ROOT / "performance" / f"early-{number}.jsonl"
        assert sha256(path.read_bytes()).hexdigest() == pin
        rows = read_records(path)
        assert len(rows) == 204
        info = diagnose(rows, "frame")
        stats = info["result"]
        assert stats["completed"] and stats["pairs"] == 100
        assert not any(stats["over_5s"].values())
        assert stats["paired_median_ms"] < 0 and all(v < 0 for v in stats["by_order_ms"].values())
        assert stats["b_faster"] + stats["b_slower"] == 100
        combined = {**stats["summary"], **info["stages"]}
        for arm in "ab":
            durations = []
            for field in ("load", "frame", "visible", "after", "total"):
                stage = combined[f"{arm}.{field}"]
                assert stage["valid"] == 100 and stage["attempts"] == 100
                durations.append(
                    " / ".join(f"{stage[col + '_ms']:.2f}" for col in ("median", "p95", "max"))
                )
            times.append(
                f"| [{number}](performance/{path.name}) | {arm.upper()} | "
                f"{stats['initial_ms'][arm]:.2f} | " + " | ".join(durations) + " |"
            )
        by = stats["by_order_ms"]
        steps = []
        for names in (("load_us",), ("frame_us",), ("load_us", "frame_us"), ("search_us",)):
            a, b = ([r for r in rows[3:-1] if r["arm"] == arm] for arm in "ab")
            value = (
                median(sum(y[k] - x[k] for k in names) for x, y in zip(a, b, strict=True)) / 1000
            )
            steps.append(f"{value:+.2f}")
        differences.append(
            f"| {number} | " + " | ".join(steps) + f" | {stats['paired_median_ms']:+.2f} | "
            f"{by['ab']:+.2f} | {by['ba']:+.2f} | {stats['b_faster']} / {stats['b_slower']} |"
        )
    return "\n".join(times), "\n".join(differences)


def test_two_early_launch_logs_and_published_decision_agree():
    text = (ROOT / "early-start.md").read_text(encoding="utf-8")
    for line in (*tables(), *PINS):
        assert text.count(line) == 1
