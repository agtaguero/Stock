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
