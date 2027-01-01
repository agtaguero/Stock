"""Pinned full-file comparison experiment. Only generated data, never an actual import."""

import argparse
import gc
import json
import shutil
import subprocess
import sys
import tracemalloc
from collections.abc import Iterator
from hashlib import sha256
from itertools import chain
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter_ns, process_time_ns

from packages.contracts.local import FileComparison, IssueKind
from services.market.file_comparison import ComparisonIndex, prepare
from tests.performance.file_comparison import payloads
from tests.performance.import_history import _dates

ROOT = Path(__file__).resolve().parents[2]
ORIGINAL = {
    "file_comparison.py": "1f0c257460757e50d8319075d574df0752c7469354146f57ef230f7ff0c71c0e",
    "imports.py": "14d1113bcd4b71b5c9ba1d0fcfcb57f529412849010ef50fc690403b5fd01462",
    "export_table.py": "7afa902a1d30c06708650e02895c9b8b9a859b50179e425a757fbe3ed52194b9",
}
COLUMNS_BASE = {
    "file_comparison.py": "5bdb833cc5231ad4d20bfd1d69fcf8ce5bfc7167ca859deec39a711d085e0adc",
    "imports.py": "f7c4e02a8e90e90b013dbabfe02bd099d2ef53c735d05ad9a44fb34ac6ae27bf",
    "export_table.py": "fc8a55ed010b56a96d13b0e47cde865f55542e9a6abff96644d0fab7528d2d3d",
}
VALUES_BASE = {
    **COLUMNS_BASE,
    "imports.py": "33c782238f0b6c3de02856b664e0f5b13a28ee451076fd696184472969f665cb",
    "export_table.py": "d357a3f708a9a06fd719554bb232b5a657e693b6c705dc71ac9e7168a9f15a80",
}
# SHA-256 of both inputs, both spans, all ordered groups (including equal and
# halted keys), field totals and three responses, locked before changing A.
EXPECTED = {
    "changed": "861d5cff0dfa562ec5e87f9f4000a0be46f9530e9bcfd411d02eb8246b6005e0",
    "mixed": "0f885b426d99a11f6597b59ce1b641063652982e100278e6b37c7260ffe5b91c",
    "exclusive": "2a40c8399a44900d067afbad2a3fd53c255f859f0372e1ec689081841e2f04bc",
}
COLUMNS = {**EXPECTED, "varied": "a8f4c55a245c61c98bbfc1deb98cc78c96f15e79b82f2dd742e848e50854d665"}
TIMES: tuple[str, ...] = ("first_ns", "cpu_ns", "last_ns", "last_cpu_ns")
MEMORY: tuple[str, ...] = ("peak_bytes", "retained_bytes")
type Step = tuple[int, str, str, int, str]


def _file(close: str, *, exclusive: bool = False) -> bytes:
    # Shenzhen's supported 30xxxx segment ends at 309799.
    codes = chain(range(1, 201), range(305000, 309800)) if exclusive else range(300000, 305000)
    header = "exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment"
    rows = (
        f"SZ,{code:06d},{day},11,13,10,{close},11,360,4200,raw\n"
        for code in codes
        for day in ("20251225", "20251226", "20251229", "20251230")
    )
    return (header + "\n" + "".join(rows)).encode()


def _varied() -> tuple[bytes, bytes]:
    """Different prices, quantities and totals. All close differences are one fen."""
    left = [
        "close,volume_shares,low,exchange,amount_yuan,adjustment,pre_close,high,open,trade_date,code"
    ]
    right = ["code,adjustflag,volume,close,preclose,date,amount,tradestatus,low,high,open,isST"]

    def decimal(n: int) -> str:
        return str(n // 100) if n % 100 == 0 else f"{n // 100}.{n % 100:02d}"

    for i, day in enumerate(_dates()):
        for j in range(80):
            index = i * 80 + j
            price = 900 + index
            shares = 10001 + index
            code = 300000 + j
            low, op, hi, prev, a, b, total = map(
                decimal,
                (price - 3, price + 1, price + 4, price - 1, price, price + 1, price * shares),
            )
            left.append(f"{a},{shares},{low},SZ,{total},raw,{prev},{hi},{op},{day},{code}")
            right.append(f"sz.{code},3,{shares},{b},{prev},{day},{total},1,{low},{hi},{op},0")

    def pack(seq: list[str]) -> bytes:
        return ("\n".join(seq) + "\n").encode()

    return pack(left), pack([right[0], *reversed(right[1:])])


def inputs(case: str) -> tuple[bytes, bytes]:
    if case == "varied":
        return _varied()
    if case == "mixed":
        return payloads()
    if case not in ("changed", "exclusive"):
        raise ValueError("未知样本")
    return _file("12"), _file("12.01", exclusive=case == "exclusive")


def last_page(case: str) -> tuple[IssueKind, int]:
    if case == "exclusive":
        return "onlyB", 1000
    return "different", 12 if case == "mixed" else 1000


def fingerprint(
    raw: tuple[bytes, bytes],
    index: ComparisonIndex,
    first: FileComparison,
    last: FileComparison,
) -> str:
    if first.a.trades != 20_000 or first.b.trades != 20_000 or len(first.fields) != 7:
        raise ValueError("试验行数或字段数有误")
    digest = sha256()
    for data in raw:
        digest.update(sha256(data).digest())
    for obj in (
        index.groups,
        first.model_dump(),
        last.model_dump(),
        index.page("300").model_dump(),
    ):
        digest.update(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode())
    return digest.hexdigest()


def measure(case: str, raw: tuple[bytes, bytes], mode: str) -> dict[str, int]:
    kind, page = last_page(case)
    gc.collect()
    if mode == "memory":
        tracemalloc.start()
        index = prepare(*raw)
        first = index.page()
        retained, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        last = index.page(kind=kind, page=page)
        result = dict(zip(MEMORY, (peak, retained), strict=True))
    else:
        start = perf_counter_ns()
        cpu = process_time_ns()
        index = prepare(*raw)
        first = index.page()
        cost = process_time_ns() - cpu
        wall = perf_counter_ns() - start
        start = perf_counter_ns()
        cpu = process_time_ns()
        last = index.page(kind=kind, page=page)
        last_cost = process_time_ns() - cpu
        last_wall = perf_counter_ns() - start
        result = dict(zip(TIMES, (wall, cost, last_wall, last_cost), strict=True))
    if fingerprint(raw, index, first, last) != COLUMNS[case]:
        raise ValueError("两份文件或核对结果与基线不符")
    return result


def plan(trial: int, *, columns: bool = False) -> Iterator[Step]:
    if trial not in (1, 2):
        raise ValueError("未知轮次")
    for case in COLUMNS if columns else EXPECTED:
        for mode, count in (("time", 8), ("memory", 1)):
            for pair in range(1, count + 1):
                for side in "AB" if (pair % 4 in (0, 1)) == (trial == 1) else "BA":
                    yield trial, case, mode, pair, side


def validate(step: Step, sample: dict) -> None:
    fields = MEMORY if step[2] == "memory" else TIMES
    if (
        not isinstance(sample, dict)
        or set(sample) != {"id", "digest", *fields}
        or sample["id"] != list(step)
        or not all(type(a) is type(b) for a, b in zip(sample["id"], step, strict=True))
        or sample["digest"] != COLUMNS[step[1]]
        or not all(type(sample[k]) is int and sample[k] > 0 for k in fields)
        or (fields == MEMORY and sample["peak_bytes"] < sample["retained_bytes"])
    ):
        raise ValueError("样本不完整、顺序有误或包含意外字段")


def verify(trial: int, lines: list[str], *, columns: bool = False) -> dict:
    by_case = {
        case: {field: {"A": [], "B": []} for field in (*TIMES, *MEMORY)}
        for case in (COLUMNS if columns else EXPECTED)
    }
    for step, line in zip(plan(trial, columns=columns), lines, strict=True):
        sample = json.loads(line)
        validate(step, sample)
        _, case, mode, _, side = step
        for field in MEMORY if mode == "memory" else TIMES:
            by_case[case][field][side].append(sample[field])
    result = {}
    for case, table in by_case.items():
        result[case] = {}
        for name, values in table.items():
            a, b = values["A"], values["B"]
            diff = [y - x for x, y in zip(a, b, strict=True)]
            result[case][name] = {
                "a": [median(a), max(a)],
                "b": [median(b), max(b)],
                "delta": median(diff),
                "lower": sum(d < 0 for d in diff),
                "tied": diff.count(0),
                "higher": sum(d > 0 for d in diff),
            }
    return result


def stage(
    directory: Path, baseline: Path, *, columns: bool = False, daily_values: bool = False
) -> None:
    pins = VALUES_BASE if daily_values else COLUMNS_BASE if columns else ORIGINAL
    base = directory / "A"
    market = Path("services/market")
    sources = {name: (baseline / market / name).read_bytes() for name in pins}
    if {name: sha256(data).hexdigest() for name, data in sources.items()} != pins:
        raise ValueError("三份基线文件的摘要不符")
    # Stage the same Python tree twice. Only the three pinned modules
    # ever come from the baseline directory, not helpers or bytecode.
    for package in ("services", "packages/contracts", "tests/performance"):
        for source in (ROOT / package).rglob("*.py"):
            target = base / source.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
    shutil.copyfile(ROOT / "packages/__init__.py", base / "packages/__init__.py")
    shutil.copytree(base, directory / "B")
    for name, data in sources.items():
        (base / market / name).write_bytes(data)


def run(trial: int, baseline: Path, *, columns: bool = False, daily_values: bool = False) -> None:
    with TemporaryDirectory() as dest:
        root = Path(dest)
        stage(root, baseline, columns=columns, daily_values=daily_values)
        for step in plan(trial, columns=columns or daily_values):
            _, case, mode, _, side = step
            completed = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-m",
                    "tests.performance.merge_rows",
                    "--worker",
                    case,
                    mode,
                ],
                env={
                    "LANG": "C.UTF-8",
                    "PYTHONHASHSEED": "0",
                    "PYTHONNOUSERSITE": "1",
                    "PYTHONTZPATH": "",
                },
                cwd=root / side,
                check=True,
                stdout=subprocess.PIPE,
                timeout=90,
            )
            sample = {"id": list(step), **json.loads(completed.stdout)}
            validate(step, sample)
            print(json.dumps(sample, separators=(",", ":")), flush=True)


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    opt = cli.add_mutually_exclusive_group(required=True)
    opt.add_argument("--worker", nargs=2)
    opt.add_argument("--baseline", type=Path)
    opt.add_argument("--verify", type=Path)
    cli.add_argument("--trial", type=int, choices=(1, 2))
    suite = cli.add_mutually_exclusive_group()
    suite.add_argument(
        "--daily-values", action="store_true", help="核对逐项校验版本，同样使用四组输入"
    )
    suite.add_argument("--columns", action="store_true", help="核对列位置版本和第四组高变化输入")
    args = cli.parse_args()
    if args.worker:
        case, mode = args.worker
        raw = inputs(case)
        measure(case, raw, "time")
        print(json.dumps({"digest": COLUMNS[case], **measure(case, raw, mode)}))
    elif not args.trial:
        cli.error("请指定轮次")
    elif args.verify:
        print(
            json.dumps(
                verify(
                    args.trial,
                    args.verify.read_text().splitlines(),
                    columns=args.columns or args.daily_values,
                ),
                indent=2,
            )
        )
    else:
        run(args.trial, args.baseline, columns=args.columns, daily_values=args.daily_values)


if __name__ == "__main__":
    main()
