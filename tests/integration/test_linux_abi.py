"""Protect the Jammy baseline against newer host libraries and wheel upgrades."""

from pathlib import Path

import pytest

from infrastructure.packaging.check_abi import check, requirements, supported


def test_inspect_imports_only() -> None:
    names = requirements(
        """Version definition section '.gnu.version_d':
  0x0010: Name: GLIBCXX_3.4.32
Version needs section '.gnu.version_r' contains 2 entries:
  0x0020: Name: GLIBC_2.35  Flags: none  Version: 3
  0x0030: Name: GLIBC_2.38  Flags: none  Version: 4
  0x0040: Name: CXXABI_1.3  Flags: none  Version: 5
  0x0050: Name: GLIBCXX_3.4.22  Flags: none  Version: 6
"""
    )
    assert names == {"GLIBC_2.35", "GLIBC_2.38", "CXXABI_1.3", "GLIBCXX_3.4.22"}
    assert {s for s in names if not supported(s)} == {"GLIBC_2.38"}


def test_jammy_limits() -> None:
    for name in ("GLIBC_2.9", "GLIBC_2.35", "GLIBCXX_3.4.30", "CXXABI_1.3.13"):
        assert supported(name)
    for name in (
        "GLIBC_2.36",
        "GLIBC_2.100",
        "GLIBC_PRIVATE",
        "GLIBC_ABI_DT_RELR",
        "GLIBCXX_3.4.31",
        "CXXABI_1.3.14",
    ):
        assert not supported(name)


def test_reject_missing_runtime_and_reintroduced_host_libraries(tmp_path: Path) -> None:
    (tmp_path / "notes").write_text("GLIBC_2.40")
    with pytest.raises(ValueError, match="no ELF"):
        check(tmp_path)
    (tmp_path / "libstdc++.so.6").symlink_to("notes")
    (tmp_path / "libgcc_s.so.1").touch()
    with pytest.raises(ValueError, match="system runtime") as failure:
        check(tmp_path)
    assert "libgcc_s.so.1" in str(failure.value)
    assert "libstdc++.so.6" in str(failure.value)
