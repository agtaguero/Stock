"""Include upstream notices from the actual locked wheels and bundled JS packages."""

import json
import sys
import sysconfig
import tomllib
from importlib.metadata import distribution
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).resolve().parents[2]


def python_notices():
    version = sys.version.split()[0]
    text = Path(sysconfig.get_path("stdlib"), "LICENSE.txt").read_text()
    yield f"CPython {version}", text

    project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
    pending = [Requirement(line) for line in [*project["dependencies"], "pyinstaller"]]
    seen = set()
    while pending:
        requirement = pending.pop()
        name = canonicalize_name(requirement.name)
        # Only the CPU compatibility build is present in the frozen server.
        if name in seen or name == "polars-runtime-32":
            continue
        seen.add(name)
        package = distribution(name)
        for line in package.requires or []:
            dep = Requirement(line)
            if not dep.marker or any(
                dep.marker.evaluate({"extra": extra}) for extra in requirement.extras | {""}
            ):
                pending.append(dep)

        entries = [
            file
            for file in package.files or []
            if ".dist-info/licenses/" in str(file)
            or (
                str(file.parent).endswith(".dist-info")
                and file.name.upper().startswith(("LICENSE", "COPYING", "NOTICE"))
            )
        ]
        if not entries:
            raise ValueError(f"Missing wheel license for {name}")
        for entry in sorted(entries):
            relative = str(entry).split(".dist-info/", 1)[1]
            yield f"{package.name} {package.version} / {relative}", entry.read_text()

    if "polars-runtime-compat" not in seen:
        raise ValueError("The Polars compatibility runtime must be included")


def desktop_notices():
    modules = ROOT / "node_modules"
    packages = [
        modules / package
        for package in [
            "react",
            "react-dom",
            "lucide-react",
            "@tanstack/react-virtual",
            "ws",
            "zod",
            "electron",
        ]
    ]
    packages += [
        (modules / "react-dom").resolve().parent / "scheduler",
        (modules / "@tanstack/react-virtual").resolve().parent / "virtual-core",
    ]
    for package in packages:
        info = json.loads((package / "package.json").read_text())
        yield f"{info['name']} {info['version']}", (package / "LICENSE").read_text()


if __name__ == "__main__":
    group, path = sys.argv[1:]
    items = {"server": python_notices, "desktop": desktop_notices}[group]()
    with Path(path).open("w", encoding="utf-8") as report:
        for name, text in sorted(items):
            report.write(f"==== {name} ====\n\n{text}\n\n")
