"""Pair two explicitly supplied market-only CSVs. Never grant access or publish quotes."""

import argparse
import json
import os
import stat
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Never

from .export_table import MAX_BYTES, TableError, split_pair
from .instruments import SHANGHAI, local
from .p2_audit_input import Claim, FileSummary, read_source
from .quote_evidence import _stamp

__all__ = ["Audit", "compare_quotes", "exercise"]

type Example = tuple[int | None, int | None, tuple[str, ...]]


@dataclass(frozen=True, slots=True)
class Audit:
    left: FileSummary
    right: FileSummary
    aligned: int
    only_left: int
    only_right: int
    price_matches: int
    price_conflicts: int
    incomparable: int
    issues: tuple[tuple[str, int], ...]
    examples: tuple[Example, ...]
    independent_sources_verified: bool = False
    permission_granted: bool = False
    observation_days: int = 0


def _differences(a: Claim, b: Claim, same_source: bool) -> tuple[str, ...]:
    issues = set(a.issues + b.issues)
    if same_source:
        issues.add("same_source")
    if a.scope != b.scope:
        issues.add("scope_mismatch")
    if a.precision != b.precision:
        issues.add("precision_mismatch")
    if a.basis != b.basis and "unknown_basis" not in issues:
        issues.add("basis_mismatch")
    if a.status != b.status and "unknown_status" not in issues:
        issues.add("status_mismatch")
    if a.basis == b.basis == "raw" and a.reference and b.reference and a.reference != b.reference:
        issues.add("reference_mismatch")
    if max(a.revision, b.revision) > 1:
        if not issues:
            return ("revised_match" if a.last == b.last else "revised_difference",)
        issues.add("revised")
    if issues:
        return tuple(sorted(issues))
    return () if a.last == b.last else ("price_conflict",)


def _local_limit(stamp: datetime) -> datetime:
    try:
        return local(stamp)
    except (ValueError, OverflowError):
        raise TableError("截止时刻须带有效时区。") from None


def _check_submission(received: datetime, deadline: datetime | None) -> None:
    if deadline is not None and received > _local_limit(deadline):
        raise TableError("本机收齐两份文件时已超过提交截止，未核对。")


def _compare_at(
    a: bytes,
    b: bytes,
    received: datetime,
    cutoff: datetime | None = None,
    deadline: datetime | None = None,
) -> Audit:
    _check_submission(received, deadline)
    limit = _local_limit(cutoff) if cutoff is not None else received
    if limit > received:
        raise TableError("来源复核截止不能晚于本机收齐文件的时间。")
    left = read_source(a, "A", received, limit)
    right = read_source(b, "B", received, limit)
    shared = left.events.keys() & right.events.keys()
    counts: Counter[str] = Counter()
    examples: list[Example] = []
    matches = 0
    for key in sorted(shared):
        first, second = left.events[key], right.events[key]
        reasons = _differences(first, second, left.label == right.label)
        if not reasons:
            matches += 1
        else:
            counts.update(reasons)
            if len(examples) < 6:
                examples.append((first.line, second.line, reasons))

    # No nearest-neighbour pairing. Each unmatched event counts on its own side.
    for side, own, other in (("left", left, right), ("right", right, left)):
        symbols = {key[0] for key in other.events}
        days = {(symbol, event.date()) for symbol, event in other.events}
        for key in sorted(own.events.keys() - shared):
            symbol, event = key
            if (symbol, event.date()) in days:
                issue = "different_time"
            elif symbol in symbols:
                issue = "different_day"
            else:
                issue = "no_counterpart"
            reason = f"{side}_{issue}"
            counts[reason] += 1
            if len(examples) < 6:
                line = own.events[key].line
                examples.append(
                    (line, None, (reason,)) if side == "left" else (None, line, (reason,))
                )
    conflicts = counts["price_conflict"]
    return Audit(
        left.summary,
        right.summary,
        len(shared),
        len(left.events) - len(shared),
        len(right.events) - len(shared),
        matches,
        conflicts,
        len(shared) - matches - conflicts,
        tuple(sorted(counts.items())),
        tuple(examples),
    )


def compare_quotes(
    a: bytes,
    b: bytes,
    *,
    cutoff: datetime | None = None,
    deadline: datetime | None = None,
    clock_suspect: bool = False,
) -> Audit:
    """Cutoff filters source claims. Deadline gates the actual local receipt of both files."""
    if clock_suspect is not False:
        raise TableError("本机校时异常，未核对。")
    return _checked(a, b, datetime.now(SHANGHAI), cutoff, deadline)


def _checked(
    a: bytes, b: bytes, received: datetime, cutoff: datetime | None, deadline: datetime | None
) -> Audit:
    result = _compare_at(a, b, received, cutoff, deadline)
    if datetime.now(SHANGHAI) < received:
        raise TableError("核对期间本机时间回退，结果已撤下。")
    return result


def exercise() -> Audit:
    """Fixed synthetic evidence, including late and private counterexamples."""
    from .p2_audit_demo import synthetic

    return _compare_at(*synthetic())


def desktop_report(data: bytes | None, cutoff: str | None = None) -> dict:
    """Only the explicit example route passes None. A failed import never falls back."""
    if data is None:
        if cutoff is not None:
            raise TableError("合成样例使用固定截止时刻。")
        from .p2_audit_demo import synthetic

        a, b, received, limit = synthetic()
        report = _compare_at(a, b, received, limit)
        mode = "synthetic"
    else:
        received = datetime.now(SHANGHAI)
        if cutoff == "":
            raise TableError("可用截止时刻不能为空。")
        limit = _stamp(cutoff or "") or received
        report = _checked(*split_pair(data), received, limit, None)
        mode = "local"
    return {"mode": mode, "cutoff": limit.isoformat(), **asdict(report)}


class _Arguments(argparse.ArgumentParser):
    def error(self, message: str) -> Never:
        # argparse normally echoes unrecognized user input, which could contain paths.
        raise TableError("请使用 --demo 或指定两份本机 CSV。可用 --help 查看参数。")


def _read(path: str) -> bytes:
    normalized = path.replace("\\", "/")
    if (
        not normalized.lower().endswith(".csv")
        or normalized.startswith("//")
        or "://" in normalized
    ):
        raise TableError("只接受本机普通 CSV 文件。")
    if not stat.S_ISREG(os.stat(path, follow_symlinks=False).st_mode):
        raise TableError("只接受本机普通 CSV 文件。")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags | getattr(os, "O_BINARY", 0)), "rb") as file:
        if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
            raise TableError("只接受本机普通 CSV 文件。")
        return file.read(MAX_BYTES + 1)


def main() -> int:
    parser = _Arguments(prog="python -m services.market.p2_audit", allow_abbrev=False)
    parser.add_argument("--demo", action="store_true", help="仅运行内置合成样例")
    parser.add_argument("--cutoff", help="原采集端声明时点上限，含日期、秒和时区")
    parser.add_argument("--deadline", help="本机收齐文件的截止时刻，含日期、秒和时区")
    parser.add_argument("--clock-suspect", action="store_true", help="已知本机时钟异常时拒绝核对")
    parser.add_argument("files", nargs="*", metavar="CSV")
    try:
        args = parser.parse_args()
        if args.clock_suspect:
            raise TableError("本机校时异常，未核对。")
        if args.demo:
            if args.files or args.cutoff is not None or args.deadline is not None:
                parser.error("")
            audit = exercise()
        else:
            if len(args.files) != 2 or args.cutoff == "" or args.deadline == "":
                parser.error("")
            cutoff = _stamp(args.cutoff or "")
            deadline = _stamp(args.deadline or "")
            started = datetime.now(SHANGHAI)
            _check_submission(started, deadline)
            a, b = _read(args.files[0]), _read(args.files[1])
            received = datetime.now(SHANGHAI)
            if received < started:
                raise TableError("读取期间本机时间回退，未核对。")
            audit = _checked(a, b, received, cutoff, deadline)
    except TableError as exc:
        print(str(exc))
        return 2
    except (OSError, ValueError):
        print("本机文件或时刻无法读取，请检查两份 CSV。")
        return 2
    mode = "synthetic" if args.demo else "offline-only"
    print(json.dumps({"mode": mode, **asdict(audit)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
