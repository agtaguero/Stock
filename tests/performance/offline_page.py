"""Bind checked report data to a single offline page, including the inline script digest."""

import base64
import hashlib
import json
from pathlib import Path


def with_data(template: Path, marker: str, data: object) -> str:
    text = json.dumps(data, allow_nan=False, separators=(",", ":"))
    if "<" in text or ">" in text or "__SCRIPT_HASH__" in text:
        raise ValueError("unexpected content")
    page = template.read_text(encoding="utf-8")
    if page.count(marker) != 1 or page.count("__SCRIPT_HASH__") != 1:
        raise ValueError("missing template marker")
    source, start, section = page.partition("<script>")
    script, end, rest = section.partition("</script>")
    if (
        not (start and end)
        or marker not in script
        or "__SCRIPT_HASH__" not in source
        or "<script" in source + rest
    ):
        raise ValueError("unexpected script layout")
    script = script.replace(marker, text)
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode("ascii")
    return source.replace("__SCRIPT_HASH__", digest) + start + script + end + rest
