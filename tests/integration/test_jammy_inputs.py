"""Catch new installed Playwright inputs before starting an Ubuntu 22.04 guest."""

import re
from pathlib import Path


def test_installed_file_picker_samples_are_in_the_vm_manifest():
    script = Path("infrastructure/development/jammy-vm.sh").read_text()
    block = script.split("templates=(\n", 1)[1].split("\n)", 1)[0]
    templates = {line.strip() for line in block.splitlines()}
    direct = set()
    for path in Path("tests/e2e").rglob("*.ts"):
        for name in re.findall(r"""["'`](docs/evidence/[^"'\s`]+\.csv)["'`]""", path.read_text()):
            if "/examples/" not in name:
                direct.add(name)
    assert direct == templates, (
        f"jammy-vm.sh missing {sorted(direct - templates)}, unused {sorted(templates - direct)}"
    )
    for name in templates:
        assert re.fullmatch(r"docs/evidence/p[0-9]+/[a-z0-9-]+\.csv", name)
        path = Path(name)
        assert path.is_file() and not path.is_symlink() and path.stat().st_size > 0, name
    assert 'docs/evidence/p*/examples "${templates[@]}"' in script
    assert script.count('for template in "${templates[@]}"') == 2
    assert 'cat "/home/ubuntu/stock/$template" | cmp - "$template"' in script


if __name__ == "__main__":
    test_installed_file_picker_samples_are_in_the_vm_manifest()
    print("Ubuntu 22.04 sample manifest OK")
