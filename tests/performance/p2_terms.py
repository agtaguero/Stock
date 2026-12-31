"""Re-read the public synthetic M1 checkpoints. No model or notification I/O."""

import argparse
import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from services.evaluation.p2_attribution import statement
from services.evaluation.p2_terms import ACTIONS, BENCHMARK, Panel, Terms, panel
from services.research.p2_director import Director
from services.simulation.p2_month import STEPS

ROOT = Path(__file__).resolve().parents[2] / "docs/evidence/p2"
SOURCE = ROOT / "journey.json"
TARGET = ROOT / "terms.json"


def load() -> tuple[dict, str]:
    raw = SOURCE.read_bytes()
    month = json.loads(raw)
    if month["basis"] != "SIM-RULES / M1" or month["realSends"] or month["liveOrders"]:
        raise ValueError("只接受独立的 M1 固定账本")
    paper = month["paper"]
    if tuple((p["day"], p["stage"]) for p in paper) != STEPS:
        raise ValueError("缺少或重复的月度节点")
    return {(p["day"], p["stage"]): p for p in paper}, sha256(raw).hexdigest()


def repeat(store: Terms, roles: Panel, source: dict, n: int) -> None:
    _, kind, day, term = ACTIONS[n - 1]
    if kind == "appoint":
        store.record(n, roles.registrar)
    elif kind == "hold":
        store.record(n, roles.managers[term - 1])
    else:
        store.record(n, roles.evaluator, book=source[day, kind])


def _reject(terms: Terms, actor: object, entry: dict, benchmark: str) -> None:
    try:
        terms.record(1, actor, book=entry, benchmark=benchmark)
    except PermissionError:
        return
    raise RuntimeError("非考核席位或变更的基准进入考核记录")


def run(path: Path, replay_each: bool) -> dict:
    source, digest = load()
    roles = panel()
    snapshots = []
    with Terms(path, roles) as store:
        for actor in (Director("candidate"), roles.managers[0], roles.registrar):
            _reject(store, actor, source[1, "mark"], BENCHMARK)
        _reject(store, roles.evaluator, source[1, "mark"], "changed")
        if store.progress:
            raise RuntimeError("失败请求写入历史")
        for n in range(1, len(ACTIONS) + 1):
            repeat(store, roles, source, n)
            if replay_each:
                with Terms(path, roles) as second:
                    repeat(second, roles, source, n)
                    if second.progress != n:
                        raise RuntimeError("重复动作改变任期记录数")
            view = statement(store)
            snapshots.append(view)
    with Terms(path, roles) as again:
        for n in range(1, len(ACTIONS) + 1):
            repeat(again, roles, source, n)
        result = statement(again)
        if result != snapshots[-1]:
            raise RuntimeError("重新打开或重放改变了成绩")
    return dict(
        **result,
        sourceSha256=digest,
        denied=4,
        # A compact history of the moments at which a new term starts.
        changes=[
            dict(
                at=s["asOf"],
                term=s["terms"][-1]["term"],
                cashFen=s["cashFen"],
                navFen=s["navFen"],
                shares=s["shares"],
                frozen=s["frozen"],
                peakFen=s["closePeakFen"],
                pending=[c["author"] for c in s["calls"] if c["correct"] is None],
            )
            for i, s in enumerate(snapshots)
            if ACTIONS[i][1] == "appoint"
        ],
    )


def render() -> str:
    with TemporaryDirectory() as a, TemporaryDirectory() as b:
        baseline = run(Path(a), False)
        if baseline != run(Path(b), True):
            raise ValueError("从第二个连接重放改变了结果")
    return (
        json.dumps(baseline, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if TARGET.is_symlink():
        raise ValueError("演练归档不能是链接文件")
    data = render().encode()
    if args.write:
        TARGET.write_bytes(data)
    elif TARGET.read_bytes() != data:
        raise ValueError("交接与归属需要重新核对")
    print("已核对 24 个账户节点、2 次交接、3 次判断。未产生新交易。")
