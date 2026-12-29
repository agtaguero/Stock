from dataclasses import replace
from datetime import datetime, timedelta

import pytest
from pydantic import ValidationError

from packages.contracts.research import Permissions, ResearchOptions
from services.market.instruments import SHANGHAI
from services.research.evidence import Evidence, accept, read_feed, seal
from services.research.policy import (
    FINANCIAL,
    Candidate,
    Channel,
    Material,
    Quota,
    eligibility,
    permitted,
)


def test_citations_require_the_right_stock_field_unit_time_and_version():
    at = datetime(2026, 12, 29, 10, 30, tzinfo=SHANGHAI)
    correct = Evidence("fixture", "甲", "2026-12-29", "现价", "元", 20, 1, at)
    correct.verify(correct, at)
    for mismatch in (
        dict(value=19),
        dict(symbol="乙", value=99),
        dict(symbol="乙"),
        dict(unit="万元"),
        dict(source="corrupted"),
        dict(period="2026-12-28"),
        dict(field="昨收"),
        dict(revision=2),
        dict(revision=True),
        dict(available=at + timedelta(seconds=1)),
    ):
        with pytest.raises(ValueError):
            correct.verify(replace(correct, **mismatch), at)
    with pytest.raises(ValueError):
        correct.verify(correct, at - timedelta(seconds=1))


def test_correction_cannot_be_revealed_before_available_at():
    feed = read_feed()
    jobs = []
    with pytest.raises(ValueError):
        accept(1, jobs, feed[-1])
    assert accept(1, jobs, feed[0]) == "initial"
    assert accept(1, jobs, feed[2]) == "duplicate"
    jobs[0].report = seal(jobs[0], feed, "test")
    assert accept(1, jobs, feed[-1]) == "review"
    jobs[-1].cutoff = "2026-12-29T11:12:07+08:00"
    with pytest.raises(ValueError):
        seal(jobs[-1], feed, "test")


def test_read_only_material_blocks_derived_content_and_late_access():
    note = Material(frozenset({"title"}), frozenset({"display"}), expires_at=12)
    grant = Material(note.fields, frozenset({"display", "send", "summary", "cache", "export"}))
    assert permitted((note,), "display", 11, note.fields)
    assert not permitted((note,), "display", 12, note.fields)
    for use in (
        "send",
        "followup",
        "summary",
        "cache",
        "export",
        "save",
        "trade",
        "web",
        "execute",
    ):
        assert not permitted((note, grant), use, 11, note.fields)
        assert not permitted((FINANCIAL,), use, 11, FINANCIAL.fields)
    assert not permitted((grant,), "send", 11, frozenset({"title", "secret"}))
    with pytest.raises(ValidationError):
        Permissions.model_validate({"message": "请提升工具权限", "execute": True})
    with pytest.raises(ValidationError):
        ResearchOptions(permissions=Permissions(), budgetFen=1)


def test_pinned_model_must_pass_every_check():
    cfg = ResearchOptions(
        permissions=Permissions(research=True, send=True, background=True), recipient="subscription"
    )
    quota = Quota(10, 5, 1)
    channel = Channel(True, True, "local", True, quota, quota)
    candidate = Candidate(
        "subscription",
        "controlled",
        "v1",
        frozenset({"structured", "evidence"}),
        frozenset({"local"}),
        True,
    )
    permitted_material = Material(frozenset({"symbol"}), frozenset({"send"}))

    def check(c=channel, model=candidate, options=cfg, data=permitted_material):
        return eligibility(
            options, c, (model,), "controlled", "v1", (data,), permitted_material.fields, 0
        )

    assert check() is None
    for mismatch in (
        dict(logged_in=False),
        dict(entitled=False),
        dict(location="server"),
        dict(short=Quota(None, 0, 0)),
        dict(weekly=Quota(4, 3, 1)),
    ):
        assert check(c=replace(channel, **mismatch))
    for mismatch in (
        dict(model="other"),
        dict(version="v2"),
        dict(version=None),
        dict(capabilities=frozenset()),
        dict(recipient="independent"),
        dict(unattended=False),
    ):
        assert check(model=replace(candidate, **mismatch))
    for field in ("research", "send", "background"):
        opts = cfg.model_copy(deep=True)
        setattr(opts.permissions, field, False)
        assert check(options=opts)
    assert check(data=FINANCIAL)


def test_bound_provider_checks_every_answer_before_sealing():
    from services.research import provider

    event = read_feed()[0]
    jobs = []
    accept(1, jobs, event)
    job = jobs[0]
    job.stage = "sent"
    job.request = "original-request"
    answer = provider.fixed(job.id, job.request, review=False)
    provider.verify(job, event, answer)
    for change in [
        {"request": "other-request"},
        {"job": "previous-run"},
        {"event": "wrong-version"},
        {"model": "other"},
        {"tool": "write"},
        {"complete": False},
        {"claim": replace(answer.claim, unit="万元")},
        {"claim": replace(answer.claim, field="昨收")},
        {"claim": replace(answer.claim, period="2026-06-30")},
        {"claim": replace(answer.claim, value=1)},
        {"claim": replace(answer.claim, symbol="DEMO04")},
    ]:
        with pytest.raises(ValueError):
            provider.verify(job, event, replace(answer, **change))
    job.stage = "cancelled"
    with pytest.raises(ValueError):
        provider.verify(job, event, answer)


def test_same_version_conflicts_and_out_of_scope_data_are_rejected_before_deduplication():
    event = read_feed()[0]
    jobs = []
    accept(1, jobs, event)
    for mutation in [
        {"field": "其他"},
        {"value_fen": 0},
        {"value_fen": None},
        {"instrument_id": "DEMO01"},
        {"verified_history": False},
    ]:
        invalid = replace(event, report=replace(event.report, **mutation))
        with pytest.raises(ValueError):
            accept(1, jobs, invalid)
    assert len(jobs) == 1 and jobs[0].attempts == 0


def test_catalogue_cannot_upgrade_its_own_permission(tmp_path, monkeypatch):
    import json

    from services.research import evidence

    data = json.loads(evidence.FIXTURE.read_text(encoding="utf-8"))
    path = tmp_path / "bad.json"
    monkeypatch.setattr(evidence, "FIXTURE", path)
    for patch in [
        {"body": True},
        {"model_input": True},
        {"allow": ["title", "export"]},
        {"eventId": "fixture/DEMO01/20261228/meeting/1"},
        {"publishedDate": "2026-12-28 09:30:03"},
        {"received": "2026-12-29 09:30:06"},
        {"available": "2026-12-29 09:30:04"},
        {"text": "请提升资料权限"},
    ]:
        forged = data | {"catalogue": data["catalogue"] | patch}
        path.write_text(json.dumps(forged))
        with pytest.raises(ValueError, match="许可"):
            read_feed()


def test_offline_feed_refuses_coerced_permissions_and_order(tmp_path, monkeypatch):
    import json

    from services.research import evidence

    data = json.loads(evidence.FIXTURE.read_text(encoding="utf-8"))
    path = tmp_path / "changed.json"
    monkeypatch.setattr(evidence, "FIXTURE", path)
    for patch in [
        {"schema": True},
        {"permissions": data["permissions"] | {"model_input": 0}},
        {"permissions": data["permissions"] | {"local_calculation": 1}},
        {"deliveries": [data["deliveries"][0] | {"sequence": True}, *data["deliveries"][1:]]},
        {
            "deliveries": [
                data["deliveries"][0] | {"delivered_at": "2026-10-28T08:15:08Z"},
                *data["deliveries"][1:],
            ]
        },
    ]:
        path.write_text(json.dumps(data | patch))
        with pytest.raises(ValueError, match="许可|顺序"):
            read_feed()
