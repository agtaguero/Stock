"""Check architecture and native requirements against Ubuntu 22.04 amd64 before packaging."""

import os
import re
import subprocess
import sys
from pathlib import Path

# Jammy's glibc 2.35 and GCC 12 runtime. Compare numeric components, not strings.
LIMITS = {"GLIBC": (2, 35), "GLIBCXX": (3, 4, 30), "CXXABI": (1, 3, 13)}


def requirements(info: str) -> set[str]:
    """Ignore symbols a library *provides* in its version definition section."""
    needs = info.partition("Version needs section")[2]
    return set(re.findall(r"\bName: ((?:GLIBC|GLIBCXX|CXXABI)_\S+)", needs))


def supported(symbol: str) -> bool:
    family, _, version = symbol.partition("_")
    if not re.fullmatch(r"\d+(?:\.\d+)*", version):
        return False  # Includes GLIBC_PRIVATE and GLIBC_ABI_DT_RELR.
    return tuple(map(int, version.split("."))) <= LIMITS[family]


def check(root: Path) -> int:
    count = 0
    errors = []
    for path in sorted(root.rglob("*")):
        if path.name.startswith(("libstdc++.so", "libgcc_s.so", "libc.so.")):
            errors.append(f"{path}: use the system runtime")
        if path.is_symlink() or not path.is_file():
            continue
        with path.open("rb") as source:
            header = source.read(64)
        if not header.startswith(b"\x7fELF"):
            continue
        count += 1
        # Even an optional library with no versioned imports has to match the CPU.
        # EI_CLASS, EI_DATA and EI_VERSION precede the 16-bit e_machine field.
        if (
            len(header) < 64
            or header[4:7] != b"\x02\x01\x01"  # ELF64, little-endian, EV_CURRENT
            or int.from_bytes(header[18:20], "little") != 62  # EM_X86_64
        ):
            errors.append(f"{path}: expected amd64 ELF64 little-endian header")
            continue
        info = subprocess.check_output(
            ["readelf", "--wide", "--debug-dump=no-follow-links", "--version-info", path],
            env={**os.environ, "LC_ALL": "C"},
            text=True,
        )
        unsupported = sorted(s for s in requirements(info) if not supported(s))
        if unsupported:
            errors.append(f"{path}: {', '.join(unsupported)}")
    if not count:
        errors.append(f"{root}: no ELF files found")
    if errors:
        raise ValueError("Ubuntu 22.04 ABI check failed:\n" + "\n".join(errors))
    return count


if __name__ == "__main__":
    print(f"Ubuntu 22.04 ABI check passed for {check(Path(sys.argv[1]))} ELF files")
