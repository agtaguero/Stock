"""Each model decision here is a local forecast with no dispatch or charge."""

import json
from dataclasses import replace
from itertools import permutations

import pytest

from services.research.p2_routing import Cut, Pin, preview, recheck
from services.research.pilot_cloud import SYNTHETIC, Blocked
from services.research.policy import FINANCIAL, Quota
from tests.performance.p2_routing import (
    ONE,
    OPENAI,
    OUTPUT,
    TWO,
    alter,
    consent,
    jobs,
    listed,
    probes,
    profiles,
    qwen,
    report,
)


def single(job, p, at=100):
    return preview((job,), (p,), at).choices[0]


def test_archive_only_contains_forecasts_and_redacted_labels():
    results = report()
    assert results == json.loads(OUTPUT.read_text(encoding="utf8"))
    assert results["version"] == "P2-CLOUD/1"
    assert {k: x["total"] for k, x in results["scenarios"].items()} == dict(
        tight=7, paused=5, missing=7, revision=7, prohibited=9, unknown=5, switched=5, normal=11
    )
    for scene in results["scenarios"].values():
        assert len(scene["entries"]) == 11
        assert all(
            x["selected"] in (None, "O-1", "O-2", "S-1", "Q-1") for x in scene["entries"].values()
        )
        assert "account" not in str(scene)
    assert len(results["review"]) == 14


def test_deterministic_priority_ignores_arrival_order_and_coalesces_steps():
    openai, deep, other = profiles()
    team = (alter(openai, weekly=Quota(13, 8, 1)), deep, other)
    choices = preview(jobs(), team, 100)
    assert choices == preview(jobs()[::-1] * 2, team, 100)
    assert [r.job.role for r in choices.choices if r.pin] == [
        "director",
        "A-counter",
        "B-counter",
        "C-counter",
        "D-counter",
        "B",
        "C",
    ]
    assert all(r.reason == "cap" for r in choices.choices if not r.pin)
    assert sum(r.assigned for r in choices.choices if r.job.scope == OPENAI) == 4
    for order in permutations(team):
        assert preview(jobs(), order, 100) == choices
    with pytest.raises(Blocked):
        preview(jobs() + (replace(jobs()[0], units=2),), team, 100)
    for duplicate in (openai, replace(openai, active=replace(OPENAI, account=2))):
        with pytest.raises(Blocked):
            preview(jobs(), (openai, duplicate), 100)


@pytest.mark.parametrize(
    "role", ["A", "B", "D", "director", "review", "comparison", "sort", "extract"]
)
def test_only_uncontrolled_ordinary_work_may_use_an_approved_substitute(role):
    p = replace(profiles()[0], directory=listed(TWO))
    job = replace(jobs()[0], role=role)
    for controlled in (False, True):
        result = single(replace(job, controlled=controlled), p)
        if role in ("sort", "extract") and not controlled:
            assert result.reason == "alternative" and result.primary_issue == "catalogue"
            assert result.pin == TWO and result.assigned == job.units
        else:
            assert result.reason == "catalogue" and not result.pin and result.assigned == 0
    assert single(replace(job, approved=(ONE,)), p).reason == "catalogue"
    assert single(replace(job, approved=(ONE, Pin("O-2", "wrong-revision"))), p).pin is None


def test_unattended_requires_both_specific_approvals_and_own_host():
    p = alter(profiles()[0], background=True)
    job = jobs()[3]
    assert single(job, p).reason == "background"
    p = consent(p, background=True)
    assert single(job, p).reason == "background"
    p = replace(
        p,
        checks=tuple(replace(t, candidate=replace(t.candidate, unattended=True)) for t in p.checks),
    )
    assert single(job, p).pin == ONE
    server = replace(OPENAI, location="server", host=2)
    assert single(replace(job, scope=server), p).reason == "scope"
    assert single(job, alter(p, location="server")).reason == "scope"
    hosted = replace(
        alter(p, location="server"),
        active=server,
        consent=server,
        directory=replace(listed(ONE, TWO), scope=server),
    )
    assert single(replace(job, scope=server), hosted).reason == "scope"
    dedicated = tuple(
        replace(t, scope=server, candidate=replace(t.candidate, locations=frozenset({"server"})))
        for t in hosted.checks
    )
    assert single(replace(job, scope=server), replace(hosted, checks=dedicated)).pin == ONE


def test_deny_after_device_workspace_or_approval_changes():
    job = jobs()[3]
    p = profiles()[0]
    for name in ("account", "workspace", "host", "revision"):
        scope = replace(OPENAI, **{name: 2})
        for trial in (
            replace(p, consent=scope),
            replace(p, active=scope),
            replace(p, directory=replace(listed(ONE), scope=scope)),
            replace(p, checks=(replace(p.checks[0], scope=scope),)),
        ):
            assert single(job, trial).reason == "scope"
    assert single(job, replace(p, consent=None)).reason == "scope"


def test_public_catalogue_is_no_proof_of_rights_version_or_qualification():
    p, _, ali = profiles()
    critic = jobs()[8]
    for status in (False, None):
        assert single(critic, replace(ali, directory=qwen(status))).reason == "rights"
    assert single(critic, ali).pin
    job = jobs()[3]
    proof = p.checks[0]
    renamed = replace(proof.compared, title="Same ID, changed name")
    for checks in (
        (),
        (proof, proof),
        (replace(proof, compared=renamed),),
        (replace(proof, assessed=101),),
        (replace(proof, until=100),),
        (replace(proof, candidate=replace(proof.candidate, version=None)),),
    ):
        assert single(job, replace(p, checks=checks)).reason == "revision"
    caps = proof.candidate.capabilities
    for capability in caps:
        bad = replace(proof, candidate=replace(proof.candidate, capabilities=caps - {capability}))
        assert single(job, replace(p, checks=(bad,))).reason == "ability"
    missing = replace(proof, roles=frozenset({"A"}))
    assert single(job, replace(p, checks=(missing,))).reason == "ability"
    assert single(job, p, 394).pin and single(job, p, 395).reason == "stale"
    assert single(job, p, 94).reason == "stale"
    assert single(job, replace(p, until=100)).reason == "expired"
    assert single(replace(job, due=100), p).reason == "expired"


def test_denial_reason_for_each_independent_control():
    p = profiles()[0]
    for key, case in probes(p).items():
        decision = single(jobs()[3], case)
        assert decision.reason == key and not decision.pin
    for key in ("pay", "search", "writeTools", "trade"):
        assert single(jobs()[3], consent(p, **{key: True})).reason == "funds"
    switched = replace(p, options=p.options.model_copy(update={"recipient": "api"}))
    assert single(jobs()[3], switched).reason == "policy"
    for raw in (None, False, 1):
        assert single(jobs()[3], replace(p, zero_extra=raw)).reason == "funds"
    for mats in [(FINANCIAL,), (SYNTHETIC, FINANCIAL), (replace(SYNTHETIC, expires_at=100),)]:
        assert single(replace(jobs()[3], materials=mats), p).reason == "material"
    assert single(replace(jobs()[3], fields=frozenset({"holding"})), p).reason == "material"


def test_both_windows_and_personal_hold_apply_before_any_job():
    p = profiles()[0]
    job = jobs()[3]
    for k in ("short", "weekly"):
        for n in range(13):
            result = single(job, alter(p, **{k: Quota(n, 3, 2)}))
            assert result.assigned == (2 if n >= 7 else 0)
        for bad in (Quota(None, 0, 0), Quota(3, False, 0), Quota(8, -1, 0), Quota(2**53, 1, 1)):
            assert single(job, alter(p, **{k: bad})).reason == "unknown"


def test_c_has_no_gpt_dependency_or_substitution():
    openai, deep, ali = profiles()
    independent = preview(jobs(), (deep, ali), 100).choices
    paused = preview(jobs(), (replace(openai, paused=True), deep, ali), 100).choices
    for item, other in zip(independent, paused, strict=True):
        if item.job.scope == OPENAI:
            assert item.reason == "absent" and other.reason == "paused"
        else:
            assert item == other and item.pin
    assert single(replace(jobs()[3], role="C"), openai).reason == "policy"
    assert single(replace(jobs()[5], role="B"), deep).reason == "policy"
    assert single(replace(jobs()[7], role="C-counter"), deep).reason == "policy"


def test_recheck_does_not_reopen_or_switch_the_frozen_selection():
    p = profiles()[0]
    missing = replace(p, directory=listed(TWO))
    original = preview((jobs()[0], jobs()[3]), (p,), 100)
    refused = recheck(original, (missing,), 101)
    assert [(x.job.role, x.reason) for x in refused.choices] == [
        ("B", "catalogue"),
        ("sort", "changed"),
    ]
    assert not any(x.pin for x in recheck(refused, (p,), 102).choices)
    alternate = preview((jobs()[0],), (missing,), 100)
    assert recheck(alternate, (p,), 101).choices[0].reason == "changed"
    assert recheck(original, (consent(p, send=False),), 101).choices[0].reason == "send"
    assert recheck(original, (p,), 101) == Cut(101, original.choices)
    for cut in (replace(original, at=102), replace(original, choices=original.choices * 2)):
        with pytest.raises(Blocked):
            recheck(cut, (p,), 101)


def test_bad_ids_quotas_and_job_limits_are_not_coerced():
    for invalid in (
        dict(number=True),
        dict(units=1.0),
        dict(due=0),
        dict(approved=()),
        dict(approved=(ONE, ONE)),
        dict(controlled=1),
        dict(role="not-a-seat"),
    ):
        with pytest.raises(Blocked):
            replace(jobs()[0], **invalid)
    with pytest.raises(Blocked):
        Pin("O-1", "")
    with pytest.raises(Blocked):
        preview((jobs()[0],) * 1025, profiles(), 100)
    with pytest.raises(Blocked):
        preview(jobs(), profiles(), True)
