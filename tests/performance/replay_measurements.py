"""Verify the published P1.7 measurement ZIP, repeat its summaries and compare report bytes."""

import argparse
import hashlib
import io
import json
import re
import tempfile
from pathlib import Path
from zipfile import BadZipFile, ZipFile, ZipInfo

from . import (
    abstention_sets,
    endurance_report,
    file_lifetime,
    frame_report,
    installed_report,
    model_abstention_report,
    model_flags_report,
    model_order_page,
    model_order_report,
    model_pairs,
    picker_probe,
    playback,
    process_tail,
    retention,
    shared_pages,
    statement_report,
    statement_ui,
    statement_ui_report,
    summary,
)

DOCS = Path(__file__).resolve().parents[2] / "docs/evidence/p17"
LATEST = "Stock-P1.7-measurements"
HISTORY = tuple(f"Stock-P1.{i}-measurements" for i in (4, 5, 6))


def pins(path: Path) -> dict[str, str]:
    """The trusted checksums are in the checked-out tag, independent of the supplied ZIP."""
    checks = {}
    for line in path.read_text(encoding="ascii").splitlines():
        digest, _, name = line.partition("  ")
        if name in checks or not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError("invalid archive list")
        checks[name] = digest
    if set(checks) != {v + ".zip" for v in (*HISTORY, LATEST)}:
        raise ValueError("wrong archive list")
    return checks


def pinned_bytes(archive: Path, expected: str, root: str) -> bytes:
    if root not in (*HISTORY, LATEST):
        raise ValueError("unknown measurement version")
    if not archive.is_file() or archive.stat().st_size > 64 * 1024**2:
        raise ValueError("invalid measurement ZIP")
    with archive.open("rb") as stream:
        data = stream.read(64 * 1024**2 + 1)
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"ZIP differs from the published {root} digest")
    return data


def unpack(archive: Path, destination: Path, expected: str, root: str) -> int:
    data = pinned_bytes(archive, expected, root)
    # Only read a pinned archive. Materialize regular files exclusively in a fresh temporary tree.
    with ZipFile(io.BytesIO(data)) as z:
        members = z.infolist()
        if len(members) > 256 or sum(f.file_size for f in members) > 160 * 1024**2:
            raise ValueError("unexpected payload size")
        manifest = {}
        directory = destination / root
        directory.mkdir()
        for entry in members:
            prefix, _, name = entry.filename.partition("/")
            if (
                prefix != root
                or entry.external_attr >> 16 != 0o100644
                or not re.fullmatch(
                    r"(?:[A-Za-z0-9_-]+/){0,3}[A-Za-z0-9_\u4e00-\u9fff-]+(?:\.[A-Za-z0-9_-]+)*",
                    name,
                )
            ):
                raise ValueError("unexpected archive entry")
            dest = directory / name
            if dest.exists():
                raise ValueError("duplicate entry")
            contents = z.read(entry)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as out:
                out.write(contents)
            if name != "SHA256SUMS":
                manifest[name] = hashlib.sha256(contents).hexdigest()
        expected_list = "".join(f"{manifest[n]}  {n}\n" for n in sorted(manifest))
        if (
            "README.txt" not in manifest
            or (directory / "SHA256SUMS").read_bytes() != expected_list.encode()
        ):
            raise ValueError("incomplete or altered contents")
    return len(manifest)


def tasks():
    """Only known input names. Counts and order are fixed by the experiment design."""
    for phase in ("busy", "quiet"):
        for kind in ("desktop", "scale", "mixed", "history"):
            for run in installed_report.ORDER:
                yield f"desktop-{phase}/ubuntu-{run}-{kind}", getattr(summary, kind)
        yield f"stream/stream-{phase}", summary.stream
    for run in (*installed_report.ORDER, "b3", "a3", "a4", "b4"):
        for block in statement_ui_report.BLOCKS:
            yield f"{block}/{run}", statement_ui.analyze
        suffix = "p16" if run.startswith("a") else "p17"
        yield f"pressure/{run}-{suffix}", summary.local_load
    for run in file_lifetime.ORDER:
        yield f"file-life/{run}", file_lifetime.validate
    for run in retention.ORDER:
        yield f"retained/{run}", retention.validate
    for run in frame_report.ORDER:
        yield f"diagnostics/{run}", summary.local_load
    yield "control/shared-pages", shared_pages.report
    yield "endurance/process-tail", process_tail.report
    for mode in ("soak", "display", "bridge"):
        yield f"endurance/{mode}", summary.soak if mode == "soak" else summary.continuous


def check_summary(root: Path, stem: str, calculate):
    source = root / (stem + ".jsonl")
    saved = json.loads(summary.measurement_summary(source, "P1.7").read_bytes())
    computed = calculate([json.loads(s) for s in source.read_bytes().splitlines()])
    if not computed.get("completed", computed.get("completed_8h")) or computed != saved:
        raise ValueError(f"summary mismatch in {stem}")


def table(write, panel, *, bom: bool = False) -> bytes:
    buffer = io.StringIO(newline="")
    write(panel, buffer)
    return buffer.getvalue().encode("utf-8-sig" if bom else "utf-8")


def reports(root: Path):
    yield "desktop.html", installed_report.render(root).encode()
    yield "visible.csv", table(statement_ui_report.export, root)
    yield "shared.csv", table(shared_pages.export, root / "control")
    yield "selection.csv", table(file_lifetime.export, root / "file-life")
    yield "pickers.csv", table(picker_probe.export, root / "pickers")
    yield "footprint.csv", table(process_tail.export, root / "endurance")
    yield "memory.html", statement_report.render(root / "memory", installed=True).encode()
    matrix = model_order_report.collect(root / "matrix")
    if model_order_report.counts(matrix) != json.loads((root / "matrix/summary.json").read_bytes()):
        raise ValueError("wrong model matrix summary")
    yield "models.csv", table(model_order_report.export, matrix, bom=True)
    yield "models.html", model_order_page.render(root / "matrix").encode()
    answers = model_abstention_report.collect(root / "abstention")
    yield "abstention.csv", table(model_abstention_report.export, answers, bom=True)
    yield "decisions.html", abstention_sets.document(root / "abstention")[0].encode()
    flags = model_flags_report.collect(root / "flags")
    yield "flags.csv", table(model_flags_report.export, flags)
    comparisons = model_pairs.collect(root)
    yield "pairs.csv", table(model_pairs.export, comparisons, bom=True)
    yield "pairs.html", model_pairs.render(comparisons).encode()
    yield "retention.csv", table(retention.export, root / "retained")
    yield (
        "diagnostics.csv",
        table(frame_report.write_csv, frame_report.compare(root / "diagnostics")[1]),
    )


def compare(documents: Path, generated) -> list[str]:
    names = []
    for name, data in generated:
        if name in names or (documents / name).read_bytes() != data:
            raise ValueError(f"report differs from {name}")
        names.append(name)
    return names


def history_reports(parent: Path, documents: Path):
    yield "endurance.html", endurance_report.render(parent).encode()
    marks = json.loads((documents / "alignment.json").read_bytes())
    _, csv = playback.measure(playback.load(parent), marks)
    yield "playback.csv", csv.encode()


def verify(archive: Path, history: Path | None, documents: Path = DOCS) -> dict:
    checks = pins(documents / "measurements.sha256")
    with tempfile.TemporaryDirectory(prefix="stock-replay-") as temp:
        parent = Path(temp)
        verified = {LATEST: unpack(archive, parent, checks[LATEST + ".zip"], LATEST)}
        if verified[LATEST] != 228:
            raise ValueError("incomplete P1.7 manifest")
        root = parent / LATEST
        items = list(tasks())
        for stem, fn in items:
            check_summary(root, stem, fn)
        names = compare(documents, reports(root))
        if history:
            for key in HISTORY:
                file = key + ".zip"
                verified[key] = unpack(history / file, parent, checks[file], key)
            names += compare(documents, history_reports(parent, documents))
        return dict(
            verified_files=verified, trace_summaries=len(items), matrix_summaries=1, identical=names
        )


_INSTRUCTIONS = """观潮 · 桌面、逐秒播放和本机核对的测量记录

四个嵌套 ZIP 保留各次核对的原始文件名和清单。只需解压最外面一层。
本包仅用于复算。要直接看图，请单独解压 Stock-P1.7-evidence.zip 并打开 index.html。

代码与各版核对范围
https://github.com/agtaguero/Stock/tree/v1.0.0-alpha.1.p1.7/docs/evidence/p17

在同一内部标签的仓库根目录使用已就绪的 Python 3.12 开发环境。
将下面的目录替换成解压出的 Stock-P1.7-replay 目录。请以仓库中的摘要为准。

d=/path/to/Stock-P1.7-replay
.venv/bin/python -m tests.performance.replay_measurements "$d/Stock-P1.7-measurements.zip" --history "$d"

命令先核对各包的 SHA-256 与压缩包内清单，在临时目录重做摘要、图表和表格，再逐字节比较。
删去 --history 及其参数可只核对 P1.7 的单版结果。复算不启动桌面、模型或外部服务。
重新测量耗时会受硬件与负载影响。这里复算已有记录，不代表实盘、模型采购或真机验收。
"""


def bundle(archive: Path, history: Path, output: Path, documents: Path = DOCS) -> None:
    """Collect just the four pinned ZIPs. Read back the exact bytes to be distributed."""
    checks = pins(documents / "measurements.sha256")
    files = {}
    for name, digest in sorted(checks.items()):
        source = archive if name == LATEST + ".zip" else history / name
        files[name] = pinned_bytes(source, digest, name.removesuffix(".zip"))
    files["README.txt"] = _INSTRUCTIONS.encode()
    files["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items())
    ).encode()
    with ZipFile(output, "x") as z:
        for name, data in sorted(files.items()):
            item = ZipInfo("Stock-P1.7-replay/" + name, (2026, 12, 30, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            z.writestr(item, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Stock-P1.7-measurements.zip")
    parser.add_argument(
        "--history", type=Path, help="folder with the P1.4, P1.5 and P1.6 measurement ZIPs"
    )
    parser.add_argument("--bundle", type=Path, help="write the four verified ZIPs to a new archive")
    args = parser.parse_args()
    if args.bundle and not args.history:
        parser.error("--bundle requires --history")
    try:
        result = verify(args.archive, args.history)
        if args.bundle:
            bundle(args.archive, args.history, args.bundle)
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, BadZipFile) as exc:
        parser.error(str(exc))
