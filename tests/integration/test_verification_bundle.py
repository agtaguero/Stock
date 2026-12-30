"""The reading bundle carries only named exhibits, no user files, models or packages."""

import hashlib
import re
import shutil
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from infrastructure.packaging import verification as book


class References(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.files: set[str] = set()

    def handle_starttag(self, tag, attrs):
        assert tag not in {"iframe", "script", "object", "form", "base"}
        for name, value in attrs:
            if name in {"src", "href"}:
                url = urlsplit(value)
                assert not url.scheme and not url.netloc
                if url.path:
                    self.files.add(url.path)


def test_home_and_named_assets() -> None:
    home = References()
    home.feed((book.PACKAGING / "verification.html").read_text())
    registered = set(book.ASSETS) | {p + "-note.html" for p in book.NOTES}
    assert home.files <= registered | {"read.css", "mark.svg", "p16/excerpt.html", "SHA256SUMS"}
    assert len(registered) == len(book.ASSETS) + len(book.NOTES)
    assert len([p for p in book.ASSETS if p.startswith("p17/views/")]) == 41
    supplemental = {"p17/alignment.json", "p17/measurements.sha256", "p17/paired.json"}
    assert supplemental <= set(book.ASSETS)
    for name in book.ASSETS:
        assert name in supplemental or Path(name).suffix in {
            ".png",
            ".csv",
            ".mp4",
            ".srt",
            ".html",
            ".pdf",
        }
        assert book.regular(book.DOCS / name)
    for stem in book.NOTES:
        assert book.regular(book.DOCS / f"{stem}.md")


def test_article_paths() -> None:
    def link(raw: str) -> str:
        return book._local_link("p17/public", raw)

    assert link("models.html") == "models.html"
    assert link("models.md#intro") == "models-note.html#intro"
    assert link("../p16/excerpt.md") == "../p16/excerpt-note.html"
    assert link("../../../README.md") == book.ONLINE + "README.md"
    assert link("https://example.org/notice#page=4") == "https://example.org/notice#page=4"
    with pytest.raises(ValueError):
        book._local_link("p17/README", "https://example.org/tracking.png", image=True)
    for raw in (
        "//example.org",
        "/etc/hosts",
        "javascript:bad",
        "data:text/html,hi",
        "../../../../README.md",
        "file:///tmp/sample",
    ):
        with pytest.raises(ValueError):
            link(raw)


def test_zip_and_checksums(tmp_path: Path) -> None:
    files = {"index.html": b"Test", "p17/chart.html": b"Chart"}
    first, other = tmp_path / "first.zip", tmp_path / "other.zip"
    book.write_archive(first, files)
    book.write_archive(other, dict(reversed(list(files.items()))))
    assert other.read_bytes() == first.read_bytes()
    with pytest.raises(FileExistsError):
        book.write_archive(first, files)
    with zipfile.ZipFile(first) as archive:
        assert archive.testzip() is None
        assert len(archive.namelist()) == len(files) + 1
        for line in archive.read(book.NAME + "/SHA256SUMS").decode().splitlines():
            digest, file = line.split("  ")
            data = archive.read(f"{book.NAME}/{file}")
            assert data == files[file]
            assert hashlib.sha256(data).hexdigest() == digest
    for key in ("../some", "SHA256SUMS", "/asset", "p17//data", "p17\\escape"):
        with pytest.raises(ValueError):
            book.write_archive(tmp_path / "invalid.zip", {key: b"x"})


def test_reader_links_resolve_inside_the_archive():
    pages = {
        "index.html": b'<a id="start" href="chapter/note.html#%E8%A1%A8">Title</a>',
        "chapter/note.html": (
            '<h1 id="表">表</h1><a href="../index.html#start">Home</a>'
            '<a href="#表">Again</a><a href="../SHA256SUMS">List</a>'
            '<a href="https://example.org/paper.pdf">Reference</a><img src="a.png">'
        ).encode(),
        "chapter/a.png": b"x",
    }
    book.check_links(pages)
    for broken in (
        '<a href="chapter/note.html#not-here">',
        '<a href="../index.html">',
        '<a href="absent.csv">',
        '<a href="chapter/%2e%2e/%2e%2e/file">',
        '<a href="file:///tmp/test">',
        '<img src="https://example.org/pixel">',
        '<video poster="//example.org/cover">',
        '<script src="https://example.org/script">',
    ):
        with pytest.raises(ValueError):
            book.check_links({**pages, "index.html": pages["index.html"] + broken.encode()})


@pytest.mark.skipif(not shutil.which("pandoc"), reason="Optional local reading bundle uses Pandoc")
def test_rich_notes_respect_local_style_policy() -> None:
    for stem in book.NOTES:
        content = book._article(stem).decode()
        assert '<a href="../index.html">' in content
        assert not re.search(r"<script|<iframe|<style| style=| src=\"https?:", content, re.I)
        assert "default-src 'none'" in content
