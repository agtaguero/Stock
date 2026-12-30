"""Assemble a self-contained local check using the desktop session calendar."""

import base64
import hashlib
import json
from datetime import date, timedelta
from pathlib import Path

from services.market.import_calendar import FIRST_YEAR, LAST_YEAR, session_number


def calendar() -> dict:
    # Use the very same session calendar as the desktop build.
    day = date(FIRST_YEAR, 1, 1)
    sessions = []
    while day.year <= LAST_YEAR:
        if session_number(day):
            sessions.append(day.strftime("%Y%m%d"))
        day += timedelta(days=1)
    return {
        "first": FIRST_YEAR,
        "last": LAST_YEAR,
        "sessions": sessions,
    }


def _read(root: Path, name: str) -> str:
    source = root / name
    if not source.is_file() or source.resolve() != source.absolute():
        raise ValueError("Expected a regular tool source")
    return source.read_text(encoding="utf-8")


def _audit(root: Path) -> str:
    """Inline a known shared module. Never follow paths supplied by the page."""
    core = _read(root, "audit.mjs")
    if not core.startswith("import {"):
        return core
    filing = "import { columns, csv, record, residual, units } from '../excerpt/filing.mjs'\n"
    if core.startswith(filing):
        return _read(root.parent / "excerpt", "filing.mjs") + "\n" + core.removeprefix(filing)
    imports, found, body = core.partition("} from '../bars.mjs'\n")
    common, exports, names = _read(root.parent, "bars.mjs").rpartition("\nexport {")
    needed = set(imports.removeprefix("import {").replace(",", " ").split())
    provided = set(names.strip().removesuffix("}").replace(",", " ").split())
    if not (found and exports and needed and needed <= provided):
        raise ValueError("Unexpected price helper import")
    return common.rstrip("\n") + "\n" + body


def standalone(root: Path, name: str, reference: dict) -> str:
    template = _read(root, name)
    data = json.dumps(reference, separators=(",", ":"))
    core = _audit(root)
    bind = _read(root, "bind.mjs")
    if not bind.startswith("import { audit } from './audit.mjs'\n"):
        raise ValueError("Unexpected import in browser tool")
    script = core + "\n" + bind.partition("\n")[2] + "\nmount(" + data + ")\n"
    top, tag, below = template.partition('<script type="module">')
    slot, close, rest = below.partition("</script>")
    if (
        template.count("__HASH__") != 1
        or template.count("__SCRIPT__") != 1
        or template.count("<script") != 1
        or not tag
        or not close
        or slot.strip() != "__SCRIPT__"
        or "</script" in script.lower()
        or any(line.startswith("import ") for line in script.splitlines())
    ):
        raise ValueError("Unsafe or missing template marker")
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode("ascii")
    return top.replace("__HASH__", digest) + tag + script + close + rest
