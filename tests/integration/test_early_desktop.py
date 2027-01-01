import sys

import pytest

from apps.server.__main__ import settings
from tests.platform.early_desktop import check


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="Linux desktop pipe")
def test_only_one_desktop_signal_activates(tmp_path):
    check([sys.executable, "-m", "apps.server"], tmp_path / "data")


@pytest.mark.parametrize(
    "options",
    [
        [],
        ["--port", "0"],
        ["--desktop", "--host", "0.0.0.0"],
        ["--desktop", "--port", "0"],
        ["--desktop", "--backup-to", "nowhere"],
        ["--desktop", "--restore-from", "nowhere"],
        ["--desktop", "--token-file", "nonexistent"],
    ],
)
def test_preparation_never_selects_maintenance_or_server(options, monkeypatch):
    monkeypatch.setenv("GUANCHAO_TOKEN", "x" * 42)
    with pytest.raises(SystemExit) as exc:
        settings(["--data-dir", "unopened", "--prepare-desktop", *options])
    assert exc.value.code == 2


def test_regular_modes_have_no_activation_step(monkeypatch):
    for flags in [[], ["--desktop"], ["--backup-to", "backup"], ["--restore-from", "backup"]]:
        monkeypatch.setenv("GUANCHAO_TOKEN", "x" * 42)
        args, _ = settings(["--data-dir", "unopened", *flags])
        assert not args.prepare_desktop
