"""Simulate the Ubuntu CI dependency step without sudo, network or package changes."""

import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(not Path("/bin/bash").exists(), reason="Ubuntu CI invokes Bash")

TOOLS = Path(__file__).resolve().parents[2] / "infrastructure" / "development"
BASE = "openssl xvfb xauth x11-utils weston dbus-daemon fonts-noto-cjk curl "
PACKAGES = {
    "noble": (BASE + "sway libgtk-3-0t64 libasound2t64 libnss3 libgbm1 pandoc binutils").split(),
    "jammy": (
        BASE + "libgtk-3-0 libasound2 libnss3 libgbm1 libxss1 libxtst6 libcups2 "
        "mutter libgl1-mesa-dri xwayland xclip xdotool openbox dbus-x11 "
        "ibus ibus-gtk3 ibus-libpinyin python3-gi python3-pyatspi at-spi2-core"
    ).split(),
}


@pytest.mark.parametrize("release", ["noble", "jammy"])
@pytest.mark.parametrize(
    ("failure", "stages", "returncode"),
    [
        ("none", "UDI", 0),
        ("update", "Uudi", 0),
        ("download", "UDudi", 0),
        ("both", "UDud", 124),
        ("install", "UDI", 100),
    ],
)
def test_runner_download_failover(
    tmp_path: Path, release: str, failure: str, stages: str, returncode: int
) -> None:
    # Capitals use the runner's sources. Lowercase uses only the checked-in Ubuntu sources.
    fake = tmp_path / "sudo"
    fake.write_text(
        """#!/bin/bash
set -eu
echo "$*" >>"$TRACE"
case "$*" in
    *--no-download*) stage=install ;;
    *--download-only*) stage=download ;;
    *update*) stage=update ;;
    *) exit 42 ;;
esac
if [[ $FAILURE == install && $stage == install ]]; then exit 100; fi
if [[ $FAILURE == both && $stage == download ]]; then exit 124; fi
if [[ $* != *ubuntu-*.sources* && $FAILURE == "$stage" ]]; then exit 124; fi
"""
    )
    fake.chmod(0o700)
    trace = tmp_path / "calls"
    # Do not fall back to the system sudo even if the fake goes missing.
    (tmp_path / "dirname").symlink_to("/usr/bin/dirname")
    result = subprocess.run(
        ["/bin/bash", str(TOOLS / "ubuntu-dependencies.sh"), release],
        cwd=tmp_path,
        env={"PATH": str(tmp_path), "TRACE": str(trace), "FAILURE": failure},
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert result.returncode == returncode, result.stderr
    assert result.stdout.count("::warning::") == int("u" in stages)
    calls = trace.read_text().splitlines()
    for call, stage in zip(calls, stages, strict=True):
        backup = stage.islower()
        assert (f"Dir::Etc::sourcelist={TOOLS}/ubuntu-{release}.sources" in call) is backup
        assert ("Dir::Etc::sourceparts=-" in call) is backup
        assert "allow-unauthenticated" not in call and "AllowInsecure" not in call
        if stage.upper() == "U":
            assert call.endswith("--error-on=any update")
        else:
            assert call.split(" --no-install-recommends ")[1].split() == PACKAGES[release]
        if stage.upper() == "I":
            assert call.startswith("apt-get ") and "--no-download install -y" in call
        else:
            budget = {"U": 90, "D": 150, "u": 120, "d": 240}[stage]
            assert call.startswith(f"timeout --kill-after=15s {budget}s apt-get ")
            if stage.upper() == "D":
                assert "--download-only install -y" in call


@pytest.mark.parametrize("release", ["noble", "jammy"])
def test_ubuntu_fallback_reuses_system_archive_key(release: str) -> None:
    sources = (TOOLS / f"ubuntu-{release}.sources").read_text().strip().split("\n\n")
    assert len(sources) == 2
    for stanza, host, suites in zip(
        sources,
        ["archive", "security"],
        [f"{release} {release}-updates {release}-backports", f"{release}-security"],
        strict=True,
    ):
        assert dict(line.split(": ", 1) for line in stanza.splitlines()) == {
            "Types": "deb",
            "URIs": f"https://{host}.ubuntu.com/ubuntu/",
            "Suites": suites,
            "Components": "main restricted universe multiverse",
            "Architectures": "amd64",
            "Signed-By": "/usr/share/keyrings/ubuntu-archive-keyring.gpg",
        }
