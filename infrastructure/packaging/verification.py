"""Bundle named verification material only. Requires Pandoc and Node at build time."""

import argparse
import hashlib
import html
import posixpath
import re
import subprocess
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .preview import DOCS, PACKAGING, ROOT, VERSION, regular

NAME = "Stock-P1.7-evidence"
NOTES = (
    "p15/endurance",
    "p15/stalls",
    "p16/endurance",
    "p16/coverage",
    "p16/excerpt",
    "p16/installed",
    "p17/README",
    "p17/installed",
    "p17/ubuntu-22",
    "p17/review",
    "p17/displays",
    "p17/public",
    "p17/periodicals",
    "p17/precision",
    "p17/minutes",
    "p17/weekly",
    "p17/gaps",
    "p17/trades",
    "p17/quarters",
    "p17/cash",
    "p17/memory",
    "p17/parse",
    "p17/performance",
    "p17/diagnostics",
    "p17/retention",
    "p17/visible",
    "p17/ubuntu",
    "p17/endurance",
    "p17/playback",
    "p17/footprint",
    "p17/selection",
    "p17/pickers",
    "p17/paired",
    "p17/replay",
    "p17/models",
    "p17/abstention",
    "p17/flags",
    "p17/pairs",
    "p17/agreement",
)
_ASSETS = (
    "p15/timing-full.html",
    "p16/model-family.html",
    "p16/coverage.html",
    "p17/ubuntu-22-candles.png",
    "p17/cash.html",
    "p17/minutes.html",
    "p17/weekly.html",
    "p17/precision.html",
    "p17/gaps.html",
    "p17/trades.html",
    "p17/quarters.html",
    "p17/memory.html",
    "p17/diagnostics.csv",
    "p17/retention.csv",
    "p17/visible.csv",
    "p17/desktop.html",
    "p17/endurance.html",
    "p17/playback.csv",
    "p17/alignment.json",
    "p17/footprint.csv",
    "p17/shared.csv",
    "p17/selection.csv",
    "p17/pickers.csv",
    "p17/paired.html",
    "p17/paired.csv",
    "p17/paired.json",
    "p17/measurements.sha256",
    "p17/review.html",
    "p17/models.html",
    "p17/models.csv",
    "p17/abstention.csv",
    "p17/decisions.html",
    "p17/flags.csv",
    "p17/agreement.csv",
    "p17/pairs.csv",
    "p17/pairs.html",
    "p17/guide.pdf",
    "p17/walkthrough.mp4",
    "p17/walkthrough.zh-CN.srt",
    "p17/examples/08-fictional-reference.csv",
    "p17/examples/09-fictional-crosscheck.csv",
    "p17/examples/10-fictional-periodical.csv",
    "p17/examples/11-fictional-daily.csv",
    "p17/examples/12-fictional-weekly.csv",
    "p17/examples/13-fictional-quarters.csv",
    "p17/examples/14-fictional-display-a.csv",
    "p17/examples/15-fictional-display-b.csv",
    "p16/examples/07-fictional-ten-thousands.csv",
    "p16/examples/disclosure-template.csv",
    "p15/examples/06-fictional-income.csv",
)
_SCENES = "account candles comparison early-team empty-team empty experiments filtered market narrow picked replay search teams why"
ASSETS = _ASSETS + tuple(
    f"p17/views/{version}-{scene}.png"
    for version in ("p0", "design", "p17")
    for scene in _SCENES.split()
    if not (version == "p0" and scene == "picked")
    and not (version == "design" and scene in {"empty", "empty-team", "narrow"})
)
ONLINE = f"https://github.com/agtaguero/Stock/blob/v{VERSION}/"


def _local_link(stem: str, raw: str, *, image: bool = False) -> str:
    ref = urlsplit(raw)
    if ref.scheme or ref.netloc:
        if image or ref.scheme != "https" or not ref.hostname or ref.username is not None:
            raise ValueError("Only user-activated HTTPS references may leave the archive")
        return raw
    path = unquote(ref.path)
    if path.startswith("/") or "\\" in path or ref.query:
        raise ValueError("Unexpected local reference")
    if not path:
        return raw
    here = posixpath.dirname("docs/evidence/" + stem)
    target = posixpath.normpath(posixpath.join(here, path))
    if target == ".." or target.startswith("../"):
        raise ValueError("Reference outside the repository")
    suffix = "#" + ref.fragment if ref.fragment else ""
    if target.startswith("docs/evidence/"):
        brief = target.removeprefix("docs/evidence/")
        if brief in (*ASSETS, "p16/excerpt.html"):
            return posixpath.relpath(target, here) + suffix
        if brief.endswith(".md") and brief[:-3] in NOTES:
            return posixpath.relpath(target[:-3] + "-note.html", here) + suffix
    if image or not (ROOT / target).exists():
        raise ValueError(f"Missing offline image or missing source in {stem}")
    return ONLINE + target + suffix


def _article(stem: str) -> bytes:
    source = regular(DOCS / f"{stem}.md")
    body = subprocess.run(
        ["pandoc", "--from=gfm-raw_html", "--to=html5", "--wrap=none", "--no-highlight"],
        input=source.read_bytes(),
        capture_output=True,
        check=True,
        timeout=25,
    ).stdout.decode()

    def rewrite(match: re.Match[str]) -> str:
        field, value = match.groups()
        result = _local_link(stem, html.unescape(value), image=field == "src")
        return f'{field}="{html.escape(result, quote=True)}"'

    body = re.sub(r'\b(href|src)="([^"]*)"', rewrite, body)
    body = body.replace(
        "<table",
        '<div class="table" tabindex="0" role="region" aria-label="数据表，可横向滚动"><table',
    )
    body = body.replace("</table>", "</table></div>")
    body = re.sub(r' style="text-align: (left|center|right);"', r' class="align-\1"', body)
    if ' style="' in body:
        raise ValueError(f"Unexpected inline style in {stem}")
    heading = re.search(r"<h1[^>]*>(.*?)</h1>", body)
    if not heading:
        raise ValueError(f"Missing title in {stem}")
    title = re.sub(r"<[^>]+>", "", heading[1])
    return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>{title} · 观潮</title><link rel="stylesheet" href="../read.css"></head><body id="top">
<header class="wrap reading"><a class="brand" href="../index.html"><img width="34" height="34" src="../mark.svg" alt="">观潮</a>
<a href="../index.html">← 回到目录</a><small>↗ 联网阅读</small></header>
<main class="wrap reading"><article>{body}</article></main>
<footer class="wrap reading"><a href="../index.html">回到目录</a><a href="#top">回到顶部 ↑</a></footer>
</body></html>""".encode()


def contents() -> dict[str, bytes]:
    items = {
        "index.html": regular(PACKAGING / "verification.html").read_bytes(),
        "read.css": regular(PACKAGING / "verification.css").read_bytes(),
        "mark.svg": regular(PACKAGING / "guanchao.svg").read_bytes(),
    }
    items.update({name: regular(DOCS / name).read_bytes() for name in ASSETS})
    for stem in NOTES:
        items[f"{stem}-note.html"] = _article(stem)
    with tempfile.TemporaryDirectory() as temp:
        output = Path(temp) / "excerpt.html"
        generator = PACKAGING / "excerpt"
        for src in ("make.mjs", "filing.mjs", "bind.mjs", "excerpt.html"):
            regular(generator / src)
        subprocess.run(["node", generator / "make.mjs", output], cwd=ROOT, check=True, timeout=30)
        items["p16/excerpt.html"] = output.read_bytes()
    return items


class _Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.anchors: set[str] = set()
        self.refs: list[tuple[str, str, str]] = []

    def handle_starttag(self, tag, attrs):
        for attr, value in attrs:
            if attr == "id" and value:
                self.anchors.add(value)
            if attr in {"src", "href", "poster"} and value:
                self.refs.append((tag, attr, value))


def check_links(items: dict[str, bytes]) -> None:
    """Check static references without requesting any pages or examining outside files."""
    pages = {}
    for name, data in items.items():
        if name.endswith(".html"):
            page = _Page()
            page.feed(data.decode())
            page.close()
            pages[name] = page
    for name, page in pages.items():
        for tag, attr, raw in page.refs:
            ref = urlsplit(raw)
            if ref.scheme or ref.netloc:
                if (
                    tag == "a"
                    and attr == "href"
                    and ref.scheme == "https"
                    and ref.hostname
                    and ref.username is None
                ):
                    continue
                if tag in {"img", "link"} and raw.startswith("data:image/"):
                    continue
                raise ValueError(f"Nonlocal asset in {name}")
            path = unquote(ref.path)
            target = (
                posixpath.normpath(posixpath.join(posixpath.dirname(name), path)) if path else name
            )
            if ref.query or "\\" in path or target not in items and target != "SHA256SUMS":
                raise ValueError(f"Unknown attachment in {name}: {target}")
            if (
                ref.fragment
                and target in pages
                and unquote(ref.fragment) not in pages[target].anchors
            ):
                raise ValueError(f"Missing anchor in {name}: {raw}")


def write_archive(output: Path, items: dict[str, bytes]) -> None:
    sums = []
    for key, data in sorted(items.items()):
        if (
            not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._/-]*", key)
            or posixpath.normpath(key) != key
            or ".." in key
            or key == "SHA256SUMS"
            or not data
        ):
            raise ValueError("Unsafe or empty attachment")
        sums.append(f"{hashlib.sha256(data).hexdigest()}  {key}\n")
    check_links(items)
    with zipfile.ZipFile(output, "x") as archive:
        for key, data in sorted({**items, "SHA256SUMS": "".join(sums).encode()}.items()):
            entry = zipfile.ZipInfo(f"{NAME}/{key}", (2026, 12, 30, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)


def main() -> None:
    parser = argparse.ArgumentParser(description="构建观潮 P1.7 离线复核资料包")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    items = contents()
    write_archive(args.output, items)
    print(f"{len(items)} files + SHA256SUMS")


if __name__ == "__main__":
    main()
