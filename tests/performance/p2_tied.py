"""Independent, offline D audit of 2.3. Never generate a model request on the network."""

import argparse
import json
from collections import Counter
from dataclasses import asdict
from fractions import Fraction
from pathlib import Path
from statistics import mean

from services.quant.p2_tied import IDS, ROWS, TRIALS, Change, exercise, file_rows, freeze
from services.research.p2_benchmark import PROVIDERS
from services.research.p2_tied import Slot, body, inspect
from tests.performance.p2_benchmark import answer_stream, render

FILE = Path(__file__).resolve().parents[2] / "docs/evidence/p2/tied-sample.json"
FAULTS = (
    "clean",
    "order",
    "wrong",
    "duplicate",
    "outside",
    "batch",
    "model",
    "usage",
    "cut",
    "late",
    "none",
)


def reference(stop: int) -> tuple[list[str], dict[str, int]]:
    # No production selection, file order, temporary labels or cut-off helper.
    cutoff = (15, (19, 20, 20)[stop], (59, 0, 1)[stop])
    scores = {}
    for i in range(1, 251):
        key = f"TEST{i:03d}"
        known = [
            r
            for r in ROWS
            if r.identity == key
            and (r.available_at.hour, r.available_at.minute, r.available_at.second) <= cutoff
        ]
        assert all(r.published_at <= r.received_at <= r.available_at for r in known)
        latest = max(r.revision for r in known)
        choices = {r.score for r in known if r.revision == latest}
        assert len(choices) == 1
        score = choices.pop()
        if score is not None:
            scores[key] = score
    order = [""] * len(scores)
    for k, v in scores.items():
        ahead = sum(n > v or (n == v and j < k) for j, n in scores.items())
        assert not order[ahead]
        order[ahead] = k
    return order, scores


def answer(slot: Slot) -> dict:
    content = json.loads(body(slot))
    message = content["input" if slot.provider == "openai" else "messages"][0]
    data = json.loads(message["content"])
    assert data.keys() == {"instruction", "task", "rows"} and len(data["rows"]) == 40
    assert all(r.keys() == {"label", "score"} for r in data["rows"])
    scores = [r["score"] for r in data["rows"]]
    centre = mean([Fraction(n) for n in scores])
    above = [r["label"] for r in data["rows"] if r["score"] > centre]
    return dict(task=data["task"], sum=sum(scores), above=above)


def attempt(slot: Slot, case: str):
    assert case in FAULTS
    if case == "none":
        return inspect(slot, None, None)
    data = answer(slot)
    if case == "order":
        data["above"].reverse()
    elif case == "wrong":
        data["sum"] += 1
    elif case == "duplicate":
        data["above"] = [slot.rows()[0].label] * 2
    elif case == "outside":
        data["above"] = ["N99999"]
    elif case == "batch":
        data = answer(Slot(slot.stop, (slot.trial + 1) % TRIALS, slot.provider))
    wire = answer_stream(slot.provider, render(data), case)
    return inspect(
        slot, 60 if case == "late" else 59, (wire[i : i + 17] for i in range(0, len(wire), 17))
    )


def changes(rows: list[Change]) -> dict:
    counts = [r.replaced for r in rows]
    return dict(
        n=len(counts),
        different=sum(n > 0 for n in counts),
        orderOnly=sum(r.reordered for r in rows),
        low=min(counts),
        high=max(counts),
    )


def audit(stop: int) -> dict:
    ranking, scores = reference(stop)
    benchmark = {key: Fraction(1, len(scores)) for key in scores}
    assert sum(benchmark.values()) == 1
    files = []
    labels = []
    sample = []
    for trial in range(TRIALS):
        fixed = freeze(stop, trial)
        assert [r.identity for r in fixed.local.ranking] == ranking
        assert all(r.score == scores[r.identity] for r in fixed.local.ranking)
        assert fixed.names == tuple(ranking[:40])
        assert fixed.local.benchmark == tuple(benchmark.items())
        assert {r.identity for r in fixed.local.removed} == set(IDS) - scores.keys()
        q = []
        for c, p in enumerate(PROVIDERS):
            current = exercise(stop, c, trial)
            assert Counter(r.score for r in current.masked) == Counter(
                scores[k] for k in ranking[:40]
            )
            if c == 0:
                files.append(current.file)
            assert current.file == files[-1]
            labels.append(current.aliases)
            slot = Slot(stop, trial, p)
            clean = attempt(slot, "clean")
            assert clean.accepted and clean.tokens is not None
            q.append(current.aliases.replaced)
        sample.append([files[-1].replaced, *q])
    checks = []
    for p in PROVIDERS:
        slot = Slot(stop, 0, p)
        cases = {}
        for tag in FAULTS:
            result = attempt(slot, tag)
            assert result.accepted == (tag in ("clean", "order"))
            cases[tag] = asdict(result)
        checks.append(cases)
    edge = scores[ranking[39]]
    line = [scores[k] for k in ranking[:40]]
    return dict(
        pool=len(scores),
        cut=edge,
        tied=sum(v == edge for v in scores.values()),
        slots=line.count(edge),
        last=ranking[39],
        next=ranking[40],
        sum=sum(line),
        above=sum(n * 40 > sum(line) for n in line),
        file=changes(files),
        aliases=changes(labels),
        differences=sample,
        checks=checks,
    )


def digest() -> list[dict]:
    return [audit(stop) for stop in range(3)]


def example() -> str:
    lines = ["item,revision,active,score,published,received,available"]
    for r in file_rows(0):
        score = "" if r.score is None else str(r.score)
        lines.append(
            ",".join(
                (
                    str(IDS.index(r.identity) + 1),
                    str(r.revision),
                    str(int(r.score is not None)),
                    score,
                    *[
                        t.strftime("%H:%M:%S")
                        for t in (r.published_at, r.received_at, r.available_at)
                    ],
                )
            )
        )
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    data = digest()
    csv = FILE.with_suffix(".csv")
    if parser.parse_args().write:
        FILE.write_text(render(data), encoding="utf-8")
        csv.write_text(example(), encoding="utf-8")
    if csv.read_text(encoding="utf-8") != example():
        raise SystemExit("请核对样例数字表与首批乱序输入")
    if FILE.read_text(encoding="utf-8") != render(data):
        raise SystemExit("请核对同分样本与三路回执的固定结果")
    print("B40/1 confirmed 96 inputs, 288 assignments, 90 additional receipts")
    for item in data:
        print({k: v for k, v in item.items() if k not in ("differences", "checks")})


if __name__ == "__main__":
    main()
