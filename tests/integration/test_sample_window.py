import json
import subprocess
from itertools import product
from pathlib import Path
from unittest.mock import patch

import pytest

from tests.platform import sample_window as checks

S = checks.SECOND


def test_every_combination_keeps_two_requests_in_any_minute_on_both_runners():
    seen = 0
    for target in ("noble", "jammy"):
        for (
            first,
            group,
            home,
            single,
            reference,
            minute,
            snapshot,
            table,
            shift,
            factors,
            paired,
            breadth,
            close,
        ) in product(("", "basis", "history", "both"), *[(True, False)] * 12):
            modes = [
                first,
                "group" if group else "",
                "home" if home else "",
                "first" if single else "",
                "reference" if reference else "",
                "minutes" if minute else "",
                "snapshot" if snapshot else "",
                "table" if table else "",
                "shift" if shift else "",
                "factors" if factors else "",
                "paired-basis" if paired else "",
                "breadth" if breadth else "",
                "close" if close else "",
            ]
            stamps = []
            actual = []
            now = 0
            for mode in filter(bool, modes):
                count = checks.SLOTS[mode]
                now += checks.wait_ns(stamps[-2:], now, count)
                assert sum(t > now - 60 * S for t in stamps) + count <= 2
                actual.extend([now] * count)
                if mode == "paired-basis":
                    now += 62 * S
                    actual.append(now)
                # Long-running desktop verification may end in the middle of the window.
                now += (seen % 65) * S
                stamps.extend([now] * count)
                assert checks.command(target, mode)[0] in {"bash", "xvfb-run"}
            assert all(c - a >= 62 * S for a, c in zip(actual, actual[2:], strict=False))
            seen += 1
    assert seen == 32768


def test_history_is_anonymous_and_failed_query_is_not_retried(tmp_path: Path):
    clock = [0]
    delays = []

    def wait(seconds):
        delays.append(seconds)
        clock[0] += round(seconds * S)

    def attempt(args, check):
        assert not check
        clock[0] += S
        return subprocess.CompletedProcess(args, 9 if args[-1] == "breadth" else 0)

    with (
        patch.object(checks.time, "monotonic_ns", side_effect=lambda: clock[0]),
        patch.object(checks.time, "sleep", side_effect=wait),
        patch.object(checks.subprocess, "run", side_effect=attempt) as called,
    ):
        assert checks.run(tmp_path, "noble", "both") == 0
        clock[0] += 125 * S
        for mode in ["home", "group", "breadth", "close"]:
            assert checks.run(tmp_path, "jammy", mode) == (9 if mode == "breadth" else 0)
        assert called.call_count == 5
        assert delays == [62, 62]
        (sample,) = tmp_path.iterdir()
        assert json.loads(sample.read_text()) == [clock[0]] * 2


def test_interrupt_leaves_blocked_state(tmp_path: Path):
    with patch.object(checks.subprocess, "run", side_effect=OSError("cannot start")) as called:
        with pytest.raises(OSError):
            checks.run(tmp_path, "noble", "home")
        with pytest.raises(ValueError):
            checks.run(tmp_path, "jammy", "group")
        assert called.call_count == 1


def test_capacity_and_exact_boundaries():
    assert checks.SLOTS == {"paired-basis": 2} | dict(
        basis=2,
        history=1,
        both=2,
        group=1,
        home=2,
        first=1,
        reference=1,
        minutes=1,
        snapshot=1,
        table=1,
        shift=2,
        factors=2,
        breadth=1,
        close=2,
    )
    assert checks.wait_ns([1, 30 * S], 62 * S, 1) == 1
    assert checks.wait_ns([1, 30 * S], 62 * S + 1, 1) == 0
    assert checks.wait_ns([1, 30 * S], 62 * S, 2) == 30 * S
    assert checks.wait_ns([1], 30 * S, 1) == 0
    assert checks.wait_ns([1], 30 * S, 2) == 32 * S + 1


@pytest.mark.parametrize("rows", [[1, 2, 3], [1, 0], [True], [1.0], [-1], [11], None, {}])
def test_clock_reversal_and_bad_records_are_not_treated_as_unused(rows):
    with pytest.raises(ValueError):
        checks.wait_ns(rows, 10, 1)


def test_only_fixed_commands_and_modes():
    assert checks.command("jammy", "basis") == ["bash", "tests/platform/jammy-check.sh", "quote"]
    for mode in ["basis", "history", "both"]:
        assert checks.command("noble", mode)[-3:] == ["tests/platform/quote-live.mjs", "SH", mode]
    assert checks.command("noble", "paired-basis")[-3:] == [
        "tests/platform/long-live.mjs",
        "SH",
        "compare",
    ]
    assert checks.command("jammy", "paired-basis") == [
        "bash",
        "tests/platform/jammy-check.sh",
        "paired-basis",
    ]
    assert checks.command("noble", "close")[-2:] == ["tests/platform/closing-live.mjs", "SH"]
    assert checks.command("noble", "first")[-2:] == ["tests/platform/first-live.mjs", "SH"]
    assert checks.command("jammy", "first") == ["bash", "tests/platform/jammy-check.sh", "first"]
    assert checks.command("noble", "factors")[-3:] == [
        "tests/platform/shift-live.mjs",
        "noble",
        "factors",
    ]
    assert checks.command("jammy", "factors") == [
        "bash",
        "tests/platform/jammy-check.sh",
        "factors",
    ]
    assert checks.command("noble", "shift")[-2:] == ["tests/platform/shift-live.mjs", "noble"]
    assert checks.command("jammy", "shift") == ["bash", "tests/platform/jammy-check.sh", "shift"]
    assert checks.command("noble", "table")[-2:] == ["tests/platform/table-live.mjs", "SH"]
    assert checks.command("jammy", "table") == ["bash", "tests/platform/jammy-check.sh", "table"]
    assert checks.command("noble", "snapshot")[-2:] == ["tests/platform/snapshot-live.mjs", "SH"]
    assert checks.command("jammy", "snapshot") == [
        "bash",
        "tests/platform/jammy-check.sh",
        "snapshot",
    ]
    assert checks.command("noble", "minutes")[-2:] == ["tests/platform/minute-live.mjs", "SH"]
    assert checks.command("jammy", "minutes") == [
        "bash",
        "tests/platform/jammy-check.sh",
        "minutes",
    ]
    assert checks.command("noble", "reference")[-2:] == ["tests/platform/reference-live.mjs", "SH"]
    assert checks.command("jammy", "reference") == [
        "bash",
        "tests/platform/jammy-check.sh",
        "reference",
    ]
    assert checks.command("noble", "home")[-1] == "tests/platform/watch-live.mjs"
    with pytest.raises(ValueError):
        checks.command("outside", "basis")
    with pytest.raises(ValueError):
        checks.command("noble", "new")


def test_no_dispatch_from_an_ordinary_test(monkeypatch):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "push")
    with pytest.raises(SystemExit):
        checks.main(["jammy", "home"])


def test_workflow_covers_each_installed_entry():
    workflow = (Path(__file__).parents[2] / ".github/workflows/application.yml").read_text()
    for system in ("noble", "jammy"):
        prefix = f"run: python3 tests/platform/sample_window.py {system} "
        selected = [line.split(prefix)[1] for line in workflow.splitlines() if prefix in line]
        assert selected == [
            '"$MODE"',
            "group",
            "home",
            "first",
            "reference",
            "minutes",
            "snapshot",
            "table",
            "shift",
            "factors",
            "paired-basis",
            "breadth",
            "close",
        ]


def test_pair_checks_cannot_skip_the_common_coordination():
    root = Path(__file__).parents[2]
    for name in ("paired-basis", "inspect-basis"):
        script = (root / f"tests/platform/{name}.mjs").read_text()
        assert "of pacedWindows(" in script
        assert "for await (" in script
    actions = (root / ".github/workflows/application.yml").read_text()
    assert "tests/platform/long-live.mjs SH compare" not in actions
    assert "bash tests/platform/jammy-check.sh paired-basis" not in actions
    assert "tests/platform/basis-windows.test.mjs" in actions
