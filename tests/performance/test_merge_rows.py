"""Check the full reconciliation trial's controls and evidence format."""

import json
from hashlib import sha256
from pathlib import Path

import pytest

from tests.performance.merge_rows import (
    COLUMNS,
    EXPECTED,
    MEMORY,
    ORIGINAL,
    TIMES,
    VALUES_BASE,
    inputs,
    plan,
    stage,
    verify,
)


def _samples(trial: int, *, columns: bool = False) -> list[str]:
    rows = []
    for step in plan(trial, columns=columns):
        _, case, mode, pair, arm = step
        fields = TIMES if mode == "time" else MEMORY
        values = dict.fromkeys(fields, 100 if arm == "A" else 96 + pair)
        rows.append(json.dumps({"id": step, "digest": COLUMNS[case], **values}))
    return rows


@pytest.mark.parametrize("trial", [1, 2])
def test_every_case_is_paired_and_reversed_on_the_second_runner(trial: int):
    order = list(plan(trial))
    assert len(order) == 54
    for case in EXPECTED:
        sides = "".join(arm for _, name, _, _, arm in order if name == case)
        assert sides == ("ABBABAAB" * 2 + "AB" if trial == 1 else "BAABABBA" * 2 + "BA")
    results = verify(trial, _samples(trial))
    for case in EXPECTED:
        assert results[case]["first_ns"] == {
            "a": [100, 100],
            "b": [100.5, 104],
            "delta": 0.5,
            "lower": 3,
            "tied": 1,
            "higher": 4,
        }
        assert results[case]["peak_bytes"]["delta"] == -3


def test_verify_exact_schedule_hashes_counts_and_types():
    rows = _samples(1)
    for invalid in (rows[1:], rows + [rows[0]], [rows[1], *rows[1:]], _samples(2)):
        with pytest.raises(ValueError):
            verify(1, invalid)
    for i, updates in (
        (0, {"digest": "0" * 64}),
        (3, {"cpu_ns": True}),
        (4, {"last_ns": 0}),
        (0, {"id": [True, "changed", "time", 1, "A"]}),
        (0, {"unexpected": "extra"}),
        (17, {"peak_bytes": 1}),
        (53, {"retained_bytes": 1.5}),
    ):
        invalid = rows.copy()
        invalid[i] = json.dumps({**json.loads(rows[i]), **updates})
        with pytest.raises(ValueError):
            verify(1, invalid)


def test_same_bytes_as_the_long_run_and_non_overlapping_symbols():
    a, b = inputs("changed")
    c, d = inputs("exclusive")
    assert a == c
    assert b == a.replace(b",10,12,11,360,", b",10,12.01,11,360,")
    assert a.count(b"\n") == b.count(b"\n") == d.count(b"\n") == 20_001
    left, right = ({row[3:9] for row in data.splitlines()[1:]} for data in (a, d))
    assert len(left) == len(right) == 5000
    assert left.isdisjoint(right)


def test_never_load_other_modules_from_an_arbitrary_baseline(tmp_path: Path, monkeypatch):
    market = Path("services/market")
    root = tmp_path / "original"
    (root / market).mkdir(parents=True)
    for name in ORIGINAL:
        (root / market / name).write_bytes(b"# only placeholders\n")
    (root / market / "__init__.py").write_text("# do not copy\n")
    dest = tmp_path / "work"
    with pytest.raises(ValueError, match="摘要"):
        stage(dest, root)
    assert not dest.exists()
    for name in ORIGINAL:
        monkeypatch.setitem(ORIGINAL, name, sha256(b"# only placeholders\n").hexdigest())
    with pytest.raises(ValueError, match="摘要"):
        stage(dest, root, columns=True)
    stage(dest, root)
    for name in ORIGINAL:
        assert (dest / "A" / market / name).read_bytes() == b"# only placeholders\n"
        assert (dest / "B" / market / name).read_bytes() != b"# only placeholders\n"
    assert (dest / "A" / market / "__init__.py").read_bytes() == (
        dest / "B" / market / "__init__.py"
    ).read_bytes()


@pytest.mark.parametrize("trial", [1, 2])
def test_column_positions_keep_prior_inputs_and_add_a_fourth_paired_sample(trial: int):
    rows = _samples(trial, columns=True)
    assert len(rows) == 72
    assert rows[:54] == _samples(trial)
    assert list(verify(trial, rows, columns=True)) == [*EXPECTED, "varied"]
    assert [row[4] for row in list(plan(trial, columns=True))[-18:]] == [
        row[4] for row in list(plan(trial))[:18]
    ]
    with pytest.raises(ValueError):
        verify(trial, rows[:54], columns=True)
    with pytest.raises(ValueError):
        verify(trial, rows)
    rows[-1] = json.dumps({**json.loads(rows[-1]), "digest": EXPECTED["changed"]})
    with pytest.raises(ValueError):
        verify(trial, rows, columns=True)


def test_moving_prices_and_volumes_cover_shuffled_headers_and_source_order():
    csv, bao = (raw.decode().splitlines() for raw in inputs("varied"))
    assert len(csv) == len(bao) == 20_001
    assert csv[0].split(",")[0] == "close"
    assert bao[0].split(",")[0] == "code"
    assert csv[1].endswith(",300000")
    assert bao[-1].startswith("sz.300000,")
    for i in (0, 1, 4):
        assert len({line.split(",")[i] for line in csv[1:]}) == 20_000


def test_daily_values_checks_its_own_reference(tmp_path: Path, monkeypatch):
    market = tmp_path / "base" / "services" / "market"
    market.mkdir(parents=True)
    for name in VALUES_BASE:
        (market / name).write_text("# pinned " + name)
    dest = tmp_path / "measured"
    with pytest.raises(ValueError, match="摘要"):
        stage(dest, tmp_path / "base", daily_values=True)
    assert not dest.exists()
    for name in VALUES_BASE:
        monkeypatch.setitem(VALUES_BASE, name, sha256((market / name).read_bytes()).hexdigest())
    with pytest.raises(ValueError, match="摘要"):
        stage(dest, tmp_path / "base", columns=True)
    stage(dest, tmp_path / "base", daily_values=True)
    for name in VALUES_BASE:
        assert (dest / "A" / "services" / "market" / name).read_bytes() == (
            market / name
        ).read_bytes()
        assert (dest / "B" / "services" / "market" / name).read_bytes() != (
            market / name
        ).read_bytes()
