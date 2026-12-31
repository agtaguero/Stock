"""Local replay of unconnected cloud channels using fictitious, non-executable IDs."""

import argparse
import json
from dataclasses import replace
from pathlib import Path

from packages.contracts.research import Permissions, ResearchOptions
from services.research.p2_catalog import Page, Scope, observe
from services.research.p2_routing import Assessment, Cut, Job, Pin, Profile, preview, recheck
from services.research.pilot_cloud import FIELDS, SYNTHETIC
from services.research.policy import Candidate, Channel, Quota

OUTPUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/routing.json"
OPENAI = Scope("openai", 1, 1, "local", 1, 1)
DEEP = replace(OPENAI, provider="deepseek")
BAILIAN = replace(OPENAI, provider="qwen")
ONE = Pin("O-1", "R1")
TWO = Pin("O-2", "R1")
DS = Pin("S-1", "R1")
QW = Pin("Q-1", "R1")


def page(scope, rights=False, **kwargs):
    return Page(
        scope, 3, 95, "authorized-inference" if rights else "models", json.dumps(kwargs).encode()
    )


def listed(*pins):
    return observe(
        (
            page(
                OPENAI,
                models=[dict(slug=p.model, visibility="list", display_name=p.model) for p in pins],
            ),
        )
    )


def qwen(allow: bool | None = True):
    cat = page(
        BAILIAN,
        success=True,
        output=dict(
            page_no=1,
            page_size=10,
            total=1,
            models=[
                dict(
                    model=QW.model,
                    name="Counter",
                    provider="qwen",
                    inference_provider="aliyun-bailian",
                    features=["function-calling"],
                    capabilities=["TG"],
                )
            ],
        ),
    )
    if allow is None:
        return observe((cat,))
    return observe(
        (
            cat,
            page(
                BAILIAN,
                True,
                success=True,
                output=dict(
                    page_no=1,
                    page_size=10,
                    total=1,
                    permissions=[dict(model=QW.model, permissions=dict(inference=allow))],
                ),
            ),
        )
    )


def approved(snapshot, roles):
    scope = snapshot.scope
    recipient = "subscription" if scope.provider == "openai" else "independent"
    options = ResearchOptions(
        recipient=recipient, permissions=Permissions(research=True, send=True)
    )
    checks = tuple(
        Assessment(
            scope,
            entry,
            Candidate(
                recipient,
                entry.key,
                "R1",
                frozenset({"usage", "evidence", "structured", "readonly-tool"}),
                frozenset({"local"}),
                False,
            ),
            frozenset(roles),
            96,
            550,
        )
        for entry in snapshot.entries
    )
    return Profile(
        scope,
        scope,
        600,
        options,
        Channel(True, True, "local", False, Quota(16, 3, 1), Quota(21, 8, 1)),
        snapshot,
        checks,
        True,
    )


def profiles() -> tuple[Profile, Profile, Profile]:
    ds = observe(
        (
            page(
                DEEP,
                object="list",
                data=[
                    dict(
                        id=DS.model,
                        object="model",
                        owned_by="deepseek",
                        name="Independent",
                        input_modalities=["text"],
                        output_modalities=["text"],
                    )
                ],
            ),
        )
    )
    return (
        approved(
            listed(ONE, TWO), ("director", "A", "B", "D", "comparison", "sort", "extract", "review")
        ),
        approved(ds, ("C", "A-counter", "B-counter")),
        approved(qwen(), ("C-counter", "D-counter")),
    )


def jobs():
    # Small requests arrive first. Two managers share a model, never an operation ID.
    def job(n, seat, scope, pins, units):
        return Job(n, seat, scope, pins, 500 + n, units, (SYNTHETIC,), FIELDS)

    return (
        job(1, "sort", OPENAI, (ONE, TWO), 1),
        job(2, "D", OPENAI, (ONE, TWO), 2),
        job(3, "comparison", OPENAI, (ONE, TWO), 1),
        job(4, "B", OPENAI, (ONE, TWO), 2),
        job(5, "A", OPENAI, (ONE, TWO), 2),
        job(6, "C", DEEP, (DS,), 2),
        job(7, "A-counter", DEEP, (DS,), 1),
        job(8, "B-counter", DEEP, (DS,), 1),
        job(9, "C-counter", BAILIAN, (QW,), 1),
        job(10, "D-counter", BAILIAN, (QW,), 1),
        job(11, "director", OPENAI, (TWO,), 2),
    )


def alter(p, **kwargs):
    return replace(p, channel=replace(p.channel, **kwargs))


def consent(p, **kwargs):
    flags = p.options.permissions.model_copy(update=kwargs)
    return replace(p, options=p.options.model_copy(update={"permissions": flags}))


def probes(p):
    proof, second = p.checks
    primary = proof.candidate
    return dict(
        identity=alter(p, logged_in=False),
        scope=replace(p, active=replace(OPENAI, location="server", host=2)),
        entitlement=alter(p, entitled=False),
        research=consent(p, research=False),
        background=alter(p, background=True),
        send=consent(p, send=False),
        incomplete=replace(p, directory=None),
        catalogue=replace(p, directory=listed(TWO)),
        revision=replace(
            p, checks=(replace(proof, candidate=replace(primary, version="R2")), second)
        ),
        ability=replace(
            p,
            checks=(
                replace(
                    proof,
                    candidate=replace(
                        primary, capabilities=primary.capabilities - {"readonly-tool"}
                    ),
                ),
                second,
            ),
        ),
        funds=replace(p, zero_extra=None),
        unknown=alter(p, weekly=Quota(None, 8, 1)),
        cap=alter(p, weekly=Quota(9, 8, 1)),
        paused=replace(p, paused=True),
    )


def summarize(cut: Cut, profile: Profile):
    ch = profile.channel
    return dict(
        short=[ch.short.remaining, ch.short.personal, ch.short.pending],
        weekly=[ch.weekly.remaining, ch.weekly.personal, ch.weekly.pending],
        total=sum(c.pin is not None for c in cut.choices),
        entries={
            c.job.role: dict(
                provider=c.job.scope.provider,
                target=c.job.approved[0].model,
                selected=c.pin.model if c.pin else None,
                issue=c.reason,
                first=c.primary_issue,
                units=c.job.units,
            )
            for c in cut.choices
        },
    )


def report() -> dict:
    first, deep, other = profiles()
    work = jobs()
    sequence = probes(first)
    baseline = preview(work, (first, deep, other), 100)

    def run(p=first, q=other):
        return summarize(preview(work, (p, deep, q), 100), p)

    scenarios = dict(
        tight=run(alter(first, weekly=Quota(13, 8, 1))),
        paused=run(sequence["paused"]),
        missing=run(sequence["catalogue"]),
        revision=run(sequence["revision"]),
        prohibited=run(q=replace(other, directory=qwen(None))),
        unknown=run(sequence["unknown"]),
        switched=summarize(
            recheck(baseline, (sequence["scope"], deep, other), 101), sequence["scope"]
        ),
        normal=run(),
    )
    target = work[3]
    checks = {
        key: preview((target,), (profile,), 100).choices[0].reason
        for key, profile in sequence.items()
    }
    if checks != dict(zip(sequence, sequence, strict=True)):
        raise RuntimeError("任务预检与拒绝原因不符")
    return dict(version="P2-CLOUD/1", scenarios=scenarios, review=checks)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    data = report()
    content = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if parser.parse_args().write:
        OUTPUT.write_text(content, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != content:
        raise SystemExit("云端岗位预检与存档不符")
    print(
        data["version"], {k: v["total"] for k, v in data["scenarios"].items()}, len(data["review"])
    )


if __name__ == "__main__":
    main()
