import base64
import csv
import hashlib
import json
import re
import shutil
import tomllib
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest

from apps.server import VERSION as backend_version
from infrastructure.packaging import offline_pack, preview, trial_guide
from infrastructure.packaging.minutes.make import assemble as minutes_page


def test_desktop_service_python_and_lock_have_the_same_version() -> None:
    root = preview.ROOT
    desktop = json.loads((root / "package.json").read_bytes())["version"]
    assert desktop == preview.VERSION == backend_version
    # Map the internal P1.x build to the Python local version suffix.
    python_version = re.sub(
        r"-(alpha|beta|rc)\.(\d+)(?:\.(p\d+\.\d+(?:\.\d+)?))?$",
        lambda m: (
            {"alpha": "a", "beta": "b", "rc": "rc"}[m[1]] + m[2] + ("+" + m[3] if m[3] else "")
        ),
        desktop,
    )
    project = tomllib.loads((root / "pyproject.toml").read_text())["project"]
    packages = tomllib.loads((root / "uv.lock").read_text())["package"]
    assert project["version"] == python_version
    assert [p["version"] for p in packages if p["name"] == project["name"]] == [python_version]


def packages(folder: Path) -> Path:
    folder.mkdir()
    lines: list[str] = []
    for name in preview.PACKAGES:
        payload = f"Demo {name}".encode()
        (folder / name).write_bytes(payload)
        lines.append(f"{hashlib.sha256(payload).hexdigest()}  {name}\n")
    (folder / "SHA256SUMS").write_text("".join(lines))
    return folder


@pytest.mark.parametrize("fault", ["changed", "extra", "duplicate", "link", "bad_commit"])
def test_reject_damaged_or_ambiguous_build(tmp_path: Path, fault: str) -> None:
    release = packages(tmp_path / "release")
    target = tmp_path / "output"
    checksum = release / "SHA256SUMS"
    binary = release / preview.PACKAGES[0]
    commit = "e" * 40
    if fault == "changed":
        binary.write_bytes(b"different")
    if fault == "extra":
        checksum.write_text(checksum.read_text() + "0" * 64 + "  local.csv\n")
    if fault == "duplicate":
        checksum.write_text(checksum.read_text().splitlines(keepends=True)[0] * 2)
    if fault == "link":
        binary.symlink_to(binary.rename(tmp_path / "outside"))
    if fault == "bad_commit":
        commit = "invalid"
    with pytest.raises(ValueError):
        preview.assemble(commit, release, target)
    assert not target.exists()


@pytest.mark.skipif(shutil.which("node") is None, reason="Offline image packaging needs Node")
def test_publish_only_verified_packages_and_portable_samples(tmp_path: Path) -> None:
    release = packages(tmp_path / "release")
    (release / "local.csv").write_text("Excluded from export")
    target = tmp_path / "trial"
    commit = "e" * 40
    preview.assemble(commit, release, target)
    files = {str(p.relative_to(target)) for p in target.rglob("*") if p.is_file()}
    assert len(files) == 76
    assert (target / "00-START.html").read_text() == preview.trial_guide_html()
    assert "00-START.html" in (target / "README.txt").read_text()
    page = (target / trial_guide.FILENAME).read_text()
    assert "script-src 'none'" in page and "connect-src 'none'" in page
    assert "<script" not in page and "<iframe" not in page and "<base" not in page
    (style,) = re.findall(r"<style>(.*?)</style>", page, re.S)
    digest = base64.b64encode(hashlib.sha256(style.encode()).digest()).decode()
    assert f"style-src 'sha256-{digest}'" in page
    links = re.findall(r'href="([^"]+)"', page)
    assert all(f'id="{href[1:]}"' in page for href in links if href.startswith("#"))
    local = [v for v in links if not v.startswith("#")]
    expected = {
        name
        for name in files
        if (name.startswith(("Stock-P2-", "Stock-P1.9-")) and name.endswith(".html"))
        or (name.startswith("examples/") and name.endswith(".csv"))
    }
    assert len(local) == len(expected) == 18 + 26 + 6
    assert set(local) == expected
    assert page.count(" download ") == 32 and preview.VERSION in page
    assert "看后决定" in page and "拆开估值差" in page and "缓存用量" in page
    assert "Ctrl + Shift + K" in page and "免费数据可能延迟" in page
    payload = offline_pack.bundle()
    assert offline_pack.bundle() == payload
    with ZipFile(BytesIO(payload)) as archive:
        assert archive.testzip() is None
        names = expected | {trial_guide.FILENAME}
        assert archive.namelist() == sorted(names | {"SHA256SUMS"})
        for name in names:
            assert archive.read(name) == (target / name).read_bytes()
        assert archive.read("SHA256SUMS").decode().splitlines() == [
            f"{preview.sha256(target / name)}  {name}" for name in sorted(names)
        ]
    for page, marker in (
        ("Stock-P2-background.html", "送达还是获证"),
        ("Stock-P2-year-review.html", "跨年敏感度"),
        ("Stock-P2-channel-paths.html", "何时看到"),
        ("Stock-P2-channel-paths.html", "看后决定"),
        ("Stock-P2-channel-paths.html", "拆开估值差"),
        ("Stock-P2-background.html", "回执配对"),
        ("Stock-P2-cloud-trial.html", "缓存用量"),
    ):
        assert marker in (target / page).read_text(encoding="utf-8")
    for page in (
        "lab",
        "notices",
        "execution",
        "book",
        "transport",
        "cohort",
        "quarter",
        "shared-book",
        "background",
        "year-review",
        "overnight",
        "benchmark",
        "cloud-trial",
        "team-deadline",
        "channel-paths",
        "tied-sample",
    ):
        html = (target / f"Stock-P2-{page}.html").read_bytes()
        assert html == (preview.DOCS / "p2" / f"{page}.html").read_bytes()
        assert b"default-src 'none'" in html and b"connect-src 'none'" in html
    assert (target / "Stock-P1.9-performance.html").read_bytes() == (
        preview.DOCS / "p19/performance.html"
    ).read_bytes()
    assert "两轮长测" in preview.trial_guide_html()
    five = (target / "Stock-P1.9-five-minute.html").read_bytes()
    assert five == (preview.DOCS / "p19/five-minute.html").read_bytes()
    assert b"default-src 'none'" in five and b"connect-src 'none'" in five
    for name, lines in {
        "12-fictional-cohort-plans.csv": 21,
        "13-fictional-cohort-prints.csv": 78,
        "quarter-accounts-template.csv": 125,
        "quarter-costs-template.csv": 6,
        "14-fictional-freshness.csv": 5,
        "15-fictional-year-Q01.csv": 483,
        "16-fictional-year-Q02.csv": 486,
        "17-fictional-year-Q03.csv": 486,
        "18-fictional-year-REF.csv": 486,
        "19-fictional-attempts-before.csv": 14,
        "20-fictional-attempts-after.csv": 14,
        "21-fictional-benchmark.csv": 21,
        "22-fictional-tied-sample.csv": 258,
        "23-fictional-cohort-views.csv": 21,
        "24-fictional-joint-peer.csv": 5,
        "25-fictional-cloud-trial.csv": 15,
        "26-fictional-cohort-actions.csv": 21,
        "five-minute-template.csv": 1,
        "daily-proof-template.csv": 1,
    }.items():
        data = (target / "examples" / name).read_bytes()
        assert data == preview.REVIEW_FILES[name].read_bytes()
        assert len(data.splitlines()) == lines
    book = preview.ROOT / "apps/desktop/renderer/quotes/book-template.csv"
    assert (target / "examples/11-fictional-book.csv").read_bytes() == book.read_bytes()
    quote = preview.ROOT / "apps/desktop/renderer/quotes/quote-template.csv"
    assert (target / "examples/10-fictional-quote.csv").read_bytes() == quote.read_bytes()
    assert (target / "Stock-P1.7-guide.pdf").read_bytes().startswith(b"%PDF-")
    with (target / "Stock-P1.7-walkthrough.mp4").open("rb") as video:
        assert video.read(8)[4:] == b"ftyp"
    captions = (target / "Stock-P1.7-walkthrough.zh-CN.srt").read_text()
    assert captions.count(" --> ") == 14
    assert "0.83%" in captions and "1.68%" in captions and "08 和 09" in captions
    assert (target / "Stock-P1.6-guide.pdf").read_bytes().startswith(b"%PDF-")
    with (target / "Stock-P1.6-walkthrough.mp4").open("rb") as video:
        assert video.read(8)[4:] == b"ftyp"
    subtitles = (target / "Stock-P1.6-walkthrough.zh-CN.srt").read_text()
    assert subtitles.count(" --> ") == 13
    report = (target / "Stock-P1.6-models.html").read_text()
    assert "全称提示" in report and "default-src 'none'" in report
    full = (target / "Stock-P1.6-models-full.html").read_text()
    assert "三种名称" in full and "default-src 'none'" in full
    coverage = (target / "Stock-P1.6-coverage.html").read_text()
    assert "两路都缺" in coverage and "connect-src 'none'" in coverage
    assert "local.csv" not in files
    readme = (target / "README.txt").read_text()
    assert commit in readme and "@COMMIT@" not in readme
    assert "Ubuntu 22.04 / 24.04" in readme and preview.PACKAGES[0] in readme
    assert f"/blob/{commit}/docs/evidence/p17/ubuntu-22.md" in readme
    assert b"data:image/png;base64," in (target / "Stock-P0-vs-P1.4.html").read_bytes()
    review = (target / "Stock-P1.7-review.html").read_text()
    assert "L081" in review and "L037" in review
    assert review.count("data:image/png;base64,") == 41
    assert "img-src data:" in review and "connect-src 'none'" in review
    assert (target / "Stock-P1.7-minutes.html").read_text() == minutes_page()
    orders = (target / "Stock-P1.7-models.html").read_text()
    assert "同一份利润表，行号选对了吗" in orders
    with (target / "Stock-P1.7-models.csv").open(encoding="utf-8-sig", newline="") as stream:
        header, *rows = csv.reader(stream)
    data = json.loads(orders.split("const source = ", 1)[1].splitlines()[0])
    assert data["header"] == header and data["rows"] == rows and len(rows) == 1536
    assert all(len(row) == 12 for row in rows)
    assert all(cell[:1] not in ("=", "-", "+", "@") for row in rows for cell in row)
    memory = (target / "Stock-P1.7-memory.html").read_text()
    traces = json.loads(memory.split("const data = ", 1)[1].splitlines()[0])
    assert set(traces) == {f"{key}{index}" for key in "abcpq" for index in (1, 2)} | {"a3", "a4"}
    assert all(trace["samples"] for trace in traces.values())
    for page in (review, orders, memory):
        assert "connect-src 'none'" in page
        (body,) = re.findall(r"<script>(.*?)</script>", page, re.S)
        digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
        assert f"script-src 'sha256-{digest}'" in page
    tool = (target / "Stock-P1.6-excerpt.html").read_text()
    assert "从公告摘录利润表" in tool and "connect-src 'none'" in tool
    assert "__SCRIPT__" not in tool and "__HASH__" not in tool
    checksums = (target / "SHA256SUMS").read_text().splitlines()
    assert len(checksums) == 75
    for line in checksums:
        digest, name = line.split("  ")
        files.remove(name)
        assert preview.sha256(target / name) == digest
    assert files == {"SHA256SUMS"}
    examples = target / "examples"
    assert (examples / "README.md").read_text().startswith("# 用二十六个虚构文件试用观潮 P1.9.11")
    numbered = sorted(p.name[:2] for p in examples.glob("[0-9][0-9]-*.csv"))
    assert numbered == [f"{i:02}" for i in range(1, 27)]
    assert "08-fictional-reference.csv" in (examples / "README.md").read_text()
    assert "09-fictional-crosscheck.csv" in (examples / "README.md").read_text()
    links = re.findall(r"\]\(([^)]+\.csv)\)", (examples / "README.md").read_text())
    assert set(links) == {p.name for p in examples.glob("*.csv")}
    with pytest.raises(FileExistsError):
        preview.assemble(commit, release, target)


def test_guide_does_not_accept_unmapped_pages_samples_or_unsafe_urls() -> None:
    entries = set(preview.ASSETS)
    samples = {
        Path(name).name
        for name in (
            *preview.SAMPLES,
            *preview.REVIEW_FILES,
            preview.QUOTE_SAMPLE,
            preview.BOOK_SAMPLE,
        )
    }
    assert trial_guide.build(preview.VERSION, entries, samples) == preview.trial_guide_html()
    for invalid in (entries | {"Stock-P2-surprise.html"}, entries - {"Stock-P2-background.html"}):
        with pytest.raises(ValueError, match="offline destination"):
            trial_guide.build(preview.VERSION, invalid, samples)
    for invalid in (
        samples - {"template-only.csv"},
        samples | {"profile.csv"},
        (samples - {"10-fictional-quote.csv"}) | {"10-fictional-../../other.csv"},
        (samples - {"10-fictional-quote.csv"}) | {"09-fictional-second.csv"},
        (samples - {"10-fictional-quote.csv"}) | {'10-fictional-"href=".csv'},
    ):
        with pytest.raises(ValueError, match="examples or templates"):
            trial_guide.build(preview.VERSION, entries, invalid)
    with pytest.raises(ValueError, match="version"):
        trial_guide.build("<img>", entries, samples)
