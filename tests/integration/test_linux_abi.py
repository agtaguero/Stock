"""Protect the Jammy baseline against newer host libraries and wheel upgrades."""

import struct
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


def shared_header() -> bytes:
    # A complete ELF64 shared-object header without sections or a program.
    # e_ident, e_type, e_machine, e_version and e_ehsize. Other fields are zero.
    return struct.pack("<16sHHI28xH10x", b"\x7fELF\x02\x01\x01", 3, 62, 1, 64)


def test_amd64_includes_extensionless_libraries(tmp_path: Path) -> None:
    (tmp_path / "app").write_bytes(shared_header())
    (tmp_path / "nested").mkdir()
    (tmp_path / "nested" / "library").write_bytes(shared_header())
    (tmp_path / "alias.so").symlink_to("nested/library")
    (tmp_path / "readme").write_bytes(b"archive includes \x7fELF")
    assert check(tmp_path) == 2


@pytest.mark.parametrize(
    ("offset", "value"),
    [(4, 1), (5, 2), (6, 0), (18, 183), (19, 1)],
    ids=["x32", "big-endian", "unknown-version", "aarch64", "machine-high-byte"],
)
def test_one_mismatched_runtime_rejects_whole_desktop(
    tmp_path: Path, offset: int, value: int
) -> None:
    (tmp_path / "app").write_bytes(shared_header())
    backend = tmp_path / "resources" / "backend"
    backend.mkdir(parents=True)
    other = bytearray(shared_header())
    other[offset] = value
    (backend / "optional.so").write_bytes(other)
    with pytest.raises(ValueError, match=r"optional\.so: expected amd64"):
        check(tmp_path)


@pytest.mark.parametrize("size", [4, 19, 63])
def test_reject_incomplete_native_header(tmp_path: Path, size: int) -> None:
    (tmp_path / "native").write_bytes(shared_header()[:size])
    with pytest.raises(ValueError, match="native: expected amd64"):
        check(tmp_path)
