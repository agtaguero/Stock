"""Assemble a P1.9.10 trial kit from a verified Linux build and named examples."""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

if __package__:
    from . import trial_guide
else:
    import trial_guide

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs/evidence"
PACKAGING = ROOT / "infrastructure/packaging"
VERSION = "1.0.0-alpha.1.p1.9.10"
PACKAGES = (
    f"guanchao-stock-p1-{VERSION}-linux-amd64.deb",
    f"stock-server-{VERSION}-linux-amd64.tar.gz",
)
ASSETS = {
    "Stock-P2-cloud-trial.html": "p2/cloud-trial.html",
    "Stock-P2-team-deadline.html": "p2/team-deadline.html",
    "Stock-P2-channel-paths.html": "p2/channel-paths.html",
    "Stock-P2-tied-sample.html": "p2/tied-sample.html",
    "Stock-P2-overnight.html": "p2/overnight.html",
    "Stock-P2-benchmark.html": "p2/benchmark.html",
    "Stock-P2-year-review.html": "p2/year-review.html",
    "Stock-P2-shared-book.html": "p2/shared-book.html",
    "Stock-P2-background.html": "p2/background.html",
    "Stock-P1.9-five-minute.html": "p19/five-minute.html",
    "Stock-P1.9-performance.html": "p19/performance.html",
    "Stock-P2-cohort.html": "p2/cohort.html",
    "Stock-P2-quarter.html": "p2/quarter.html",
    "Stock-P2-book.html": "p2/book.html",
    "Stock-P2-transport.html": "p2/transport.html",
    "Stock-P2-lab.html": "p2/lab.html",
    "Stock-P2-notices.html": "p2/notices.html",
    "Stock-P2-execution.html": "p2/execution.html",
    "Stock-P1.7-guide.pdf": "p17/guide.pdf",
    "Stock-P1.7-models.html": "p17/models.html",
    "Stock-P1.7-models.csv": "p17/models.csv",
    "Stock-P1.7-memory.html": "p17/memory.html",
    "Stock-P1.7-minutes.html": "p17/minutes.html",
    "Stock-P1.7-walkthrough.mp4": "p17/walkthrough.mp4",
    "Stock-P1.7-walkthrough.zh-CN.srt": "p17/walkthrough.zh-CN.srt",
    "Stock-P1.6-coverage.html": "p16/coverage.html",
    "Stock-P1.6-models-full.html": "p16/model-family.html",
    "Stock-P1.6-guide.pdf": "p16/guide.pdf",
    "Stock-P1.6-walkthrough.mp4": "p16/walkthrough.mp4",
    "Stock-P1.6-walkthrough.zh-CN.srt": "p16/walkthrough.zh-CN.srt",
    "Stock-P1.6-models.html": "p16/model-checks.html",
    "Stock-P1.5-guide.pdf": "p15/guide.pdf",
    "Stock-P1.5-timing.html": "p15/timing.html",
    "Stock-P1.5-walkthrough.mp4": "p15/walkthrough.mp4",
    "Stock-P1.5-walkthrough.zh-CN.srt": "p15/walkthrough.zh-CN.srt",
}
QUOTE_SAMPLE = "examples/10-fictional-quote.csv"
BOOK_SAMPLE = "examples/11-fictional-book.csv"
REVIEW_FILES = {
    "12-fictional-cohort-plans.csv": DOCS / "p2/cohort-plans.csv",
    "13-fictional-cohort-prints.csv": DOCS / "p2/cohort-prints.csv",
    "quarter-accounts-template.csv": DOCS / "p2/quarter-accounts.csv",
    "quarter-costs-template.csv": DOCS / "p2/quarter-costs.csv",
    "14-fictional-freshness.csv": ROOT / "apps/desktop/renderer/quotes/freshness-template.csv",
    "15-fictional-year-Q01.csv": DOCS / "p2/year-Q01.csv",
    "16-fictional-year-Q02.csv": DOCS / "p2/year-Q02.csv",
    "17-fictional-year-Q03.csv": DOCS / "p2/year-Q03.csv",
    "18-fictional-year-REF.csv": DOCS / "p2/year-REF.csv",
    "19-fictional-attempts-before.csv": DOCS / "p2/attempts-before.csv",
    "20-fictional-attempts-after.csv": DOCS / "p2/attempts-after.csv",
    "21-fictional-benchmark.csv": DOCS / "p2/benchmark.csv",
    "22-fictional-tied-sample.csv": DOCS / "p2/tied-sample.csv",
    "23-fictional-cohort-views.csv": DOCS / "p2/cohort-views.csv",
    "24-fictional-joint-peer.csv": DOCS / "p2/joint-peer.csv",
    "25-fictional-cloud-trial.csv": DOCS / "p2/cloud-trial.csv",
    "26-fictional-cohort-actions.csv": DOCS / "p2/cohort-actions.csv",
    "five-minute-template.csv": DOCS / "p19/five-minute-template.csv",
    "daily-proof-template.csv": DOCS / "p19/daily-proof-template.csv",
}
SAMPLES = (
    "p14/examples/01-fictional-raw.csv",
    "p14/examples/02-fictional-tushare.csv",
    "p14/examples/03-fictional-baostock.csv",
    "p14/examples/04-fictional-update.csv",
    "p14/examples/05-fictional-chart.csv",
    "p15/examples/06-fictional-income.csv",
    "p16/examples/07-fictional-ten-thousands.csv",
    "p16/examples/disclosure-template.csv",
    "p17/examples/08-fictional-reference.csv",
    "p17/examples/09-fictional-crosscheck.csv",
    "p14/examples/template-only.csv",
)


def regular(path: Path) -> Path:
    if not path.is_file() or path.resolve() != path.absolute() or not path.stat().st_size:
        raise ValueError(f"Expected a nonempty file without symlinks: {path.name}")
    return path


def trial_samples() -> dict[str, Path]:
    sources = [
        *((Path(name).name, DOCS / name) for name in SAMPLES),
        *REVIEW_FILES.items(),
        (Path(QUOTE_SAMPLE).name, ROOT / "apps/desktop/renderer/quotes/quote-template.csv"),
        (Path(BOOK_SAMPLE).name, ROOT / "apps/desktop/renderer/quotes/book-template.csv"),
    ]
    result = dict(sources)
    if len(result) != len(sources) or any(Path(n).name != n for n in result):
        raise ValueError("Expected unique sample destinations")
    return result


def trial_guide_html() -> str:
    return trial_guide.build(VERSION, set(ASSETS), set(trial_samples()))


def sha256(path: Path) -> str:
    with regular(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def copy_packages(release: Path, target: Path) -> None:
    lines = regular(release / "SHA256SUMS").read_text().splitlines()
    if len(lines) != len(PACKAGES):
        raise ValueError("Expected two Linux package checksums")
    for name in PACKAGES:
        shutil.copyfile(regular(release / name), target / name)
        if f"{sha256(target / name)}  {name}" not in lines:
            raise ValueError(f"Incorrect package checksum or filename: {name}")


def assemble(commit: str, release: Path, target: Path) -> None:
    if not re.fullmatch("[a-f0-9]{40}", commit):
        raise ValueError("Pass the full build commit")
    if json.loads((ROOT / "package.json").read_text())["version"] != VERSION:
        raise ValueError("Update the trial kit for this application version")
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        stage = Path(temp) / "trial"
        stage.mkdir()
        copy_packages(release, stage)
        for name, source in ASSETS.items():
            shutil.copyfile(regular(DOCS / source), stage / name)
        samples = stage / "examples"
        samples.mkdir()
        for name, path in trial_samples().items():
            shutil.copyfile(regular(path), samples / name)
        (stage / trial_guide.FILENAME).write_text(trial_guide_html(), encoding="utf-8")
        readme = regular(PACKAGING / "preview-README.txt").read_text()
        (stage / "README.txt").write_text(readme.replace("@COMMIT@", commit))
        examples = regular(DOCS / "p16/examples/README.md").read_text()
        examples = examples.replace(
            "用七个虚构文件试用观潮 P1.6", "用二十六个虚构文件试用观潮 P1.9.10"
        ).replace("安装 P1.6 后", "安装 P1.9.10 后")
        extra = regular(DOCS / "p17/examples/README.md").read_text()
        # The companion checks have separate downloads outside the installed examples.
        extra = extra.partition("\n<!-- offline-attachments -->")[0]
        examples = examples.replace(
            "## 先核对，不保存",
            extra + "\n## 10 虚构报价与证据缺项\n\n在主窗口打开「查看真实行情」→「核对行情文件」，"
            "选择 [10 号虚构样例](10-fictional-quote.csv)。第一行字段齐全，第二行缺成交时刻、昨收且状态未知。"
            "两行均为虚构，只核对声明，不保存，也不用按「查询行情」。\n\n"
            "## 11 单日盘口与提醒延迟\n\n"
            "用浏览器打开 Stock-P2-book.html，选 [11 号虚构样例](11-fictional-book.csv)。"
            "可分别按手机和邮件的确认时刻比较候选报价。也可在桌面选「盘口与提醒延迟」。\n\n"
            "## 12 至 14 多笔与行情时效，另附季度模板\n\n"
            "打开 Stock-P2-cohort.html，一起选择[计划](12-fictional-cohort-plans.csv)"
            "和[观察](13-fictional-cohort-prints.csv)。注意错过的计划仍在分母内。\n\n"
            "打开 Stock-P2-quarter.html，可先看虚构季度的买前检查，再试[日结模板](quarter-accounts-template.csv)"
            "和[开销模板](quarter-costs-template.csv)。两份表的金额均留空，须自行填全才能计算。\n\n"
            "主窗口打开「查看真实行情 → 核对行情文件 → 盘中时效」，选择[四行合成记录](14-fictional-freshness.csv)。\n\n"
            "## 15 至 18　跨年四表\n\n"
            "打开 Stock-P2-year-review.html，按顺序选择[候选一](15-fictional-year-Q01.csv)、"
            "[候选二](16-fictional-year-Q02.csv)、[候选三](17-fictional-year-Q03.csv)"
            "和[对照](18-fictional-year-REF.csv)。只按日线事后重放。\n\n"
            "## 19、20　多次尝试核账\n\n"
            "桌面「投研演练 → 云端通道 → 用量月报 → 多次尝试 → 本人表格」先选"
            "[待核版](19-fictional-attempts-before.csv)，再选[补回执版](20-fictional-attempts-after.csv)。"
            "两份是同一计划的不同快照，不要拼到一张表里。\n\n"
            "## 21　同题复核\n\n"
            "打开 Stock-P2-benchmark.html，先选择[两路示例](21-fictional-benchmark.csv)，"
            "在不同观察时点对比按时交卷数和共同题的正确数。全为虚构数据。\n\n"
            "## 22　同分与修订\n\n"
            "打开 Stock-P2-tied-sample.html，选择[同分样例](22-fictional-tied-sample.csv)，"
            "在 15:19:59 和 15:20:00 核对最后一名的变化。\n\n"
            "## 23　何时看到\n\n"
            "打开 Stock-P2-channel-paths.html，点「何时看到 → 用本机手记」。"
            "同时选入第 12、13 号文件及[查看手记](23-fictional-cohort-views.csv)。"
            "用 P009 核对截止同秒的补记，再看 P012 还能卖多少股。\n\n"
            "## 24　两路同查\n\n"
            "在桌面「查看真实行情 → 核对行情文件 → 盘中时效 → 两路同查」，"
            "甲表选 [14 号](14-fictional-freshness.csv)，乙表选 [24 号](24-fictional-joint-peer.csv)。"
            "每秒档检查到 8 次同刻同昨收，其中 1 次价格不同。\n\n"
            "## 25　首批试运行\n\n"
            "打开 Stock-P2-cloud-trial.html，选[逐日样例](25-fictional-cloud-trial.csv)。"
            "从第 8 天切到第 9 天再看第 14 天，核对一次短期不足与后来恢复的影响。\n\n"
            "## 26　看后决定\n\n"
            "打开 Stock-P2-channel-paths.html，点「看后决定」和「用本人记录」。"
            "将 12、13、23 和[决定样例](26-fictional-cohort-actions.csv)四份一起选，"
            "对照 P001 和 P015。等同一段时间，查看手记、本人决定和模拟成交可能不同。"
            "只想看原队与各档估值的变化时，点「拆开估值差」并用 12、13 号两表。\n\n"
            "## 其他模板\n\n"
            "[五分钟线](five-minute-template.csv)和[日线前收](daily-proof-template.csv)只有表头。"
            "按字段填入有权查看的记录后再用，只在本机打开。\n\n## 先核对，不保存",
        )
        (samples / "README.md").write_text(
            examples.replace("../../p14/examples/", "")
            .replace("../../p15/examples/", "")
            .replace(
                "../../p14/data.md",
                f"https://github.com/agtaguero/Stock/blob/{commit}/docs/evidence/p14/data.md",
            )
        )
        subprocess.run(
            ["node", regular(PACKAGING / "compare.mjs"), stage / "Stock-P0-vs-P1.4.html"],
            check=True,
            cwd=ROOT,
        )
        review = "Stock-P1.7-review.html"
        subprocess.run(
            ["node", regular(PACKAGING / "compare.mjs"), stage / review, "--review"],
            check=True,
            cwd=ROOT,
        )
        excerpt = PACKAGING / "excerpt"
        for source in ("filing.mjs", "bind.mjs", "excerpt.html"):
            regular(excerpt / source)
        tool = "Stock-P1.6-excerpt.html"
        subprocess.run(["node", regular(excerpt / "make.mjs"), stage / tool], check=True, cwd=ROOT)
        # Publish only the named files. A stray local CSV must never enter a build.
        names = {
            *PACKAGES,
            *ASSETS,
            trial_guide.FILENAME,
            review,
            tool,
            "README.txt",
            "examples/README.md",
            QUOTE_SAMPLE,
            BOOK_SAMPLE,
            "Stock-P0-vs-P1.4.html",
        }
        names.update("examples/" + Path(source).name for source in SAMPLES)
        names.update("examples/" + name for name in REVIEW_FILES)
        if {str(p.relative_to(stage)) for p in stage.rglob("*") if p != samples} != names:
            raise ValueError("Unexpected trial kit contents")
        (stage / "SHA256SUMS").write_text(
            "".join(f"{sha256(stage / name)}  {name}\n" for name in sorted(names))
        )
        stage.rename(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("commit", help="Full commit used to build the packages")
    parser.add_argument("--release", type=Path, default=ROOT / "release")
    parser.add_argument("--output", type=Path, default=ROOT / "build/preview")
    args = parser.parse_args()
    assemble(args.commit, args.release.absolute(), args.output.absolute())
