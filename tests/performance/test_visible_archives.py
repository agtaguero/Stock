"""Verify the renderer/locator trial before drawing timing conclusions."""

from hashlib import sha256
from pathlib import Path
from statistics import median

from .paired_launch import read_records
from .visible_launch import diagnose

PINS = {
    ("observe", 1): "d5b31dfa25b9816c0c1f1597f4b4e985aaf4fc2549e842212ee468a44fa10692",
    ("observe", 2): "66d9069f1ae5b66116504ee618b46eee710701fa32bdfee946aaf3807ba295e9",
    ("frame", 1): "a07bf0bc2b2244a703c76d24ac7952aabad62c740f23c8189914073b18f2be0e",
    ("frame", 2): "354c0ad6f405490093ea9fecc113393745cff9d89c4b7c6493ff9a57832d0269",
}
ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p19"


def published():
    groups = []
    diffs = []
    for (mode, rnd), expected in PINS.items():
        path = ROOT / "performance" / f"visible-{mode}-{rnd}.jsonl"
        assert sha256(path.read_bytes()).hexdigest() == expected
        rows = read_records(path)
        info = diagnose(rows, mode)
        stats = info["result"]
        assert stats["completed"] and stats["pairs"] == 100 and not any(stats["over_5s"].values())
        times = {**info["stages"], **stats["summary"]}
        label = ("并记" if mode == "observe" else "逐帧") + str(rnd)
        for arm, version in (("a", "1.8"), ("b", "1.9")):
            delay = "—"
            if mode == "observe":
                seen = info["observed"][arm]
                assert seen["locator_first"] == 0 and seen["frame_also_slow"] == []
                assert seen["slow"] == {(2, "a"): [8], (1, "b"): [51]}.get((rnd, arm), [])
                assert seen["gap_over_400"] == ([51] if (rnd, arm) == (1, "b") else [])
                delay = f"{seen['median_gap_ms']:.1f}"
            result = []
            for k in ("frame", "after", "total"):
                result.append(
                    " / ".join(
                        f"{times[arm + '.' + k][name + '_ms']:.1f}"
                        for name in ("median", "p95", "max")
                    )
                )
            groups.append(
                f"| [{label}](performance/{path.name}) | {version} | {stats['initial_ms'][arm]:.1f} | {result[0]} | {delay} | {result[1]} | {result[2]} |"
            )
        a, b = ([r for r in rows[3:-1] if r["arm"] == arm] for arm in "ab")
        frame = (
            median(right["frame_us"] - left["frame_us"] for left, right in zip(a, b, strict=True))
            / 1000
        )
        by = stats["by_order_ms"]
        diffs.append(
            f"| {label} | {frame:+.2f} | {stats['paired_median_ms']:+.2f} | {by['ab']:+.2f} | {by['ba']:+.2f} | {stats['b_slower']} |"
        )
    return ("\n".join(groups), "\n".join(diffs))


def test_four_archives_have_consistent_measurements_and_markdown():
    text = (ROOT / "release-start.md").read_text(encoding="utf-8")
    for block in published():
        assert text.count(block) == 1
