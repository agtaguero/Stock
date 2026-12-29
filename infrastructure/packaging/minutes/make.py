"""Assemble one offline minute file checker. No runtime data or access to providers."""

import argparse
import base64
import hashlib
import json
from datetime import date, timedelta
from pathlib import Path

from services.market.import_calendar import FIRST_YEAR, LAST_YEAR, session_number
from services.market.instruments import ENDS, STARTS, hhmmss

ROOT = Path(__file__).parent


def reference() -> dict:
    # Carry the very same session calendar and auction boundary as the local build.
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
        "pairs": [
            (hhmmss(start)[:5], hhmmss(end)[:5]) for start, end in zip(STARTS, ENDS, strict=True)
        ],
    }


def read(name: str) -> str:
    source = ROOT / name
    if not source.is_file() or source.resolve() != source.absolute():
        raise ValueError("Expected a regular tool source")
    return source.read_text(encoding="utf-8")


def assemble() -> str:
    template = read("minutes.html")
    data = json.dumps(reference(), separators=(",", ":"))
    core = read("audit.mjs")
    bind = read("bind.mjs")
    if not bind.startswith("import { audit } from './audit.mjs'\n"):
        raise ValueError("Unexpected import in minutes tool")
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.output.open("x", encoding="utf-8", newline="\n") as dest:
        dest.write(assemble())
