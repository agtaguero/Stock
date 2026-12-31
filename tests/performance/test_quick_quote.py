from pathlib import Path

import pytest

from .quick_quote import PAIRS, analyze, read


def example():
    items = [dict(kind="header", pairs=PAIRS, commit="0" * 40)]
    for i in range(PAIRS + 1):
        order = "ab" if i == 0 else ("ab", "ba", "ba", "ab")[(i - 1) % 4]
        for arm in order:
            items.append(
                dict(
                    kind="launch" if i else "init",
                    arm=arm,
                    pair=i,
                    load=100,
                    click=260 if arm == "a" else 130,
                    input=280 if arm == "a" else 150 + i,
                    welcome=240 + i // 2,
                )
            )
    return [*items, dict(kind="end", pairs=PAIRS)]


def test_two_clocks_keep_initialization_separate():
    rows = example()
    rows[2].update(input=9000)
    rows[3].update(input=301)
    rows[4].update(input=350)
    result = analyze(rows)
    assert result["initial"]["b"]["input"] == 9000
    data = result["microseconds"]["input"]
    assert data["faster"] == PAIRS - 1 and data["b"]["max"] == 350 and data["b"]["p95"] == 174
    assert result["typedBeforeWelcome"] == PAIRS - 1


@pytest.mark.parametrize(
    "change",
    [
        lambda a: a.pop(),
        lambda a: a[0].update(commit="x" * 40),
        lambda a: a[-1].update(pairs=24.0),
        lambda a: a[3].update(pair=True),
        lambda a: a[4].update(arm="a"),
        lambda a: a[5].update(arm="a"),
        lambda a: a[1].update(click=200),
        lambda a: a[7].update(input=True),
        lambda a: a[12].update(welcome=91),
        lambda a: a[2].update(identity="forbidden"),
        lambda a: a[13].update(load=700),
    ],
)
def test_invalid_or_unsafe_trace(change):
    a = example()
    change(a)
    with pytest.raises(ValueError):
        analyze(a)


def test_refuse_duplicates(tmp_path: Path):
    path = tmp_path / "data"
    path.write_text('{"load":123,"load":321}')
    with pytest.raises(ValueError):
        read(path)


def published():
    from hashlib import sha256

    root = Path(__file__).resolve().parents[2] / "docs/evidence/p19"
    table = []
    for i, digest in enumerate(
        (
            "498354267146bb92025ab7b1afd5d0834937eced55c9f58a6c0ba8a9077a2b12",
            "7a80bf64f5187bdf3b499b9396431cd1280d701bbb42ea48cb9b8da6a967fb1e",
        ),
        1,
    ):
        log = root / "performance" / f"quick{i}.jsonl"
        assert sha256(log.read_bytes()).hexdigest() == digest
        data = analyze(read(log))
        assert data["commit"] == "89afb347db519632bdc62d0a7566a44ec59a0759"
        assert data["typedBeforeWelcome"] == data["microseconds"]["input"]["faster"] == PAIRS
        for key, label in (
            ("load", "文档就绪"),
            ("click", "点击完成"),
            ("input", "可以查询"),
            ("welcome", "空自选"),
        ):
            row = data["microseconds"][key]
            init = " / ".join(f"{data['initial'][arm][key] / 1000:.1f}" for arm in "ab")
            parts = [
                " / ".join(f"{row[arm][v] / 1000:.1f}" for v in ("median", "p95", "max"))
                for arm in ("a", "b", "paired")
            ]
            table.append(
                f"| {i} | {label} | {init} | " + " | ".join(parts) + f" | {row['faster']} |"
            )
    return "\n".join(table)


def test_both_installed_app_runs_match_the_published_table():
    doc = Path(__file__).resolve().parents[2] / "docs/evidence/p19/quick-open.md"
    assert doc.read_text(encoding="utf-8").count(published()) == 1
