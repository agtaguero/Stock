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
