import pytest

from .render_entry import PAIRS, analyze


def records():
    a = dict(entry=2000, scripts=3000, styles=1000, asar=5000)
    b = dict(entry=1400, scripts=2000, styles=1000, asar=4000)
    rows = [dict(kind="header", commit="e" * 40, pairs=24, a=a, b=b)]
    for i in range(25):
        for arm in "ab" if i == 0 else ("ab", "ba", "ba", "ab")[(i - 1) % 4]:
            n = 80 if not i else 100 + i - (arm == "b")
            rows.append(
                dict(
                    kind="launch" if i else "init",
                    pair=i,
                    arm=arm,
                    load=n,
                    welcome=20,
                    search=10,
                    total=n + 30,
                    quote=50,
                    through=n + 90,
                    dcl=n - 1,
                    content=None if i == 3 else n,
                )
            )
    rows.append(dict(kind="end", pairs=24))
    return rows


def test_init_is_separate_and_appearance_only_counts_pairs():
    record = analyze(records())
    assert record["first"]["a"]["load"] == 80
    assert record["microseconds"]["content"]["n"] == PAIRS - 1
    metric = record["microseconds"]["load"]
    assert metric["faster"] == 24 and metric["delta"] == -1
    assert metric["a"] == {"median": 112.5, "p95": 123, "max": 124}
    assert record["microseconds"]["search"]["equal"] == 24


@pytest.mark.parametrize(
    "edit",
    [
        lambda r: r.pop(),
        lambda r: r[2].update(arm="a"),
        lambda r: r[5].update(load=False),
        lambda r: r[8].update(total=-1),
        lambda r: r[6].update(content=0),
        lambda r: r[18].update(through=8),
        lambda r: r[1].update(kind="launch"),
        lambda r: r[2].update(note="private"),
        lambda r: r[0]["b"].update(styles=101),
        lambda r: r[0].update(commit="private"),
        lambda r: r[12].update(pair=30),
    ],
)
def test_incomplete_or_unexpected_records_fail(edit):
    rows = records()
    edit(rows)
    with pytest.raises(ValueError):
        analyze(rows)
