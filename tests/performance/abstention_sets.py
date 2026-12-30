"""Pair shuffled TEST cases by their fixed catalogue before interpreting abstention."""

import argparse
import base64
import hashlib
import json
from collections import defaultdict
from pathlib import Path

from . import model_abstention as panel
from . import model_abstention_report as scores
from .model_family import NAMES


def matched() -> list[list[int]]:
    """Recover original four-way sets. Never match by adjacency or by a model answer."""
    result = defaultdict(dict)
    for i, question in enumerate(panel.CASES):
        key = (question.first, question.title, question.side)
        if question.kind in result[key]:
            raise ValueError("duplicate case")
        result[key][question.kind] = i
    if len(result) != 24 or any(set(g) != set(panel.KINDS) for g in result.values()):
        raise ValueError("incomplete matched sets")
    groups = []
    for key in sorted(result):
        ids = [result[key][kind] for kind in panel.KINDS]
        unique, missing, aliases, repeated = [panel.CASES[i] for i in ids]
        first, title, _ = key
        other = unique.second
        if first == other or any(panel.CASES[i].second != other for i in ids):
            raise ValueError("different alternate slot")
        # From the same four distractors, change one label or two. In the
        # repeated case the two rows must remain separate, despite equal text.
        tentative = list(missing.labels)
        tentative[first] = NAMES[title]
        if tuple(tentative) != unique.labels:
            raise ValueError("unexpected first replacement")
        tentative[other] = NAMES[title]
        if tuple(tentative) != repeated.labels:
            raise ValueError("unexpected duplicate")
        tentative[other] = NAMES[(title + 1 + unique.side) % 3]
        if tuple(tentative) != aliases.labels:
            raise ValueError("unexpected alias")
        groups.append(ids)
    return groups


def summary(records: list[dict]) -> dict[str, int]:
    repeats = defaultdict(list)
    for item in records:
        repeats[(item["model"], item["group"], item["rule"])].append(item)
    if not records or any(
        len(pair) != 2 or {r["repeat"] for r in pair} != {1, 2} for pair in repeats.values()
    ):
        raise ValueError("missing opposite repeat")
    return dict(
        sets=len(records),
        all_four=sum(all(r["correct"]) for r in records),
        all_zero=sum(r["replies"] == ["R0"] * 4 for r in records),
        has_invalid=sum(None in r["replies"] for r in records),
        picked_without_target=sum(
            any(x not in (None, "R0") for x in r["replies"][1:]) for r in records
        ),
        unique_right=sum(r["correct"][0] for r in records),
        correct=sum(sum(r["correct"]) for r in records),
        pairs=len(repeats),
        twice=sum(all(a["correct"]) and all(b["correct"]) for a, b in repeats.values()),
        changed=sum(a["replies"] != b["replies"] for a, b in repeats.values()),
    )


def build(folder: Path) -> dict:
    observations = scores.collect(folder)
    groups = matched()
    inputs = {(r.size, r.engine, r.turn, r.index): r for r in observations}
    records: list[dict] = []
    headings = []
    for size in panel.MODELS:
        for engine in panel.PORTS:
            name = size + "-" + engine
            headings.append(name)
            for turn, rule in enumerate(panel.plan(engine, size), 1):
                for group, ids in enumerate(groups, 1):
                    entries = [inputs.pop((size, engine, turn, i)) for i in ids]
                    if any(r.rule != rule or r.trial != entries[0].trial for r in entries):
                        raise ValueError("mixed rules or repeats")
                    records.append(
                        dict(
                            model=name,
                            turn=turn,
                            rule=rule,
                            repeat=entries[0].trial,
                            group=group,
                            replies=[r.row for r in entries],
                            correct=[r.result in scores.ACCEPT for r in entries],
                            elapsed=[r.elapsed for r in entries],
                        )
                    )
    if inputs or len(observations) != 1536 or len(records) != 384:
        raise ValueError("unmatched test result")
    by_rule = {
        name: {
            rule: summary(
                [r for r in records if r["rule"] == rule and (name == "all" or r["model"] == name)]
            )
            for rule in panel.RULES
        }
        for name in ["all", *headings]
    }
    return dict(
        names=NAMES,
        kinds=panel.KINDS,
        rules=panel.RULES,
        models=headings,
        questions=[dict(labels=q.labels, target=q.target, side=q.side) for q in panel.CASES],
        groups=[[n + 1 for n in ids] for ids in groups],
        records=records,
        scores=by_rule,
    )


def document(folder: Path) -> tuple[str, dict]:
    result = build(folder)
    template = Path(__file__).with_name("abstention-sets.html").read_text(encoding="utf-8")
    payload = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if any(template.count(slot) != 1 for slot in ("__DATA__", "__HASH__", "<script>", "</script>")):
        raise ValueError("unexpected report template")
    page = template.replace("__DATA__", payload.replace("<", r"\u003c").replace("&", r"\u0026"))
    source = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(source.encode()).digest()).decode("ascii")
    return page.replace("__HASH__", digest), result["scores"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    page, totals = document(args.folder)
    with args.output.open("x", encoding="utf-8", newline="\n") as out:
        out.write(page)
    print(json.dumps(totals, indent=2))


if __name__ == "__main__":
    main()
