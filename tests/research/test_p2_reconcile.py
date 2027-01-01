"""Two-turn reconciliation. Never grant model access or emit real notifications."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier

import pytest

from services.research.p2_reconcile import DEADLINE, Review, State
from services.research.p2_reservations import PROVIDERS, WEEK
from services.research.p2_routing import Pin
from services.research.pilot_cloud import SYNTHETIC, Blocked
from services.research.policy import Quota
from tests.performance.p2_reconcile import (
    ORDERS,
    OUT,
    STAGES,
    STOPS,
    call,
    control,
    deliver,
    prepare,
    reading,
    reply,
    report,
)
from tests.performance.p2_routing import alter, consent
from tests.performance.p2_tool_stream import rows, verdict, wire


def test_normal_and_kill_records_are_identical_and_exhaustive():
    data = report()
    assert data == json.loads(OUT.read_text())
    assert data["sameAfterClose"] and not data["localFallback"]
    assert data["externalRequests"] == data["spentFen"] == data["ordersSent"] == 0
    assert data["concurrent"] == {p: [1, 1] for p in PROVIDERS}
    assert set(data["orders"]) == {a + "-" + b for a in ORDERS for b in ORDERS}
    for key, providers in data["orders"].items():
        assert tuple(providers) == PROVIDERS
        for run in providers.values():
            for k, (order, s) in enumerate(zip(key.split("-"), run["intermediate"], strict=True)):
                assert s["calls"] == k + 1
                assert s["meters"] == k + int(order == "meter")
                assert s["tokens"] == (200 * k + (270 if k else 200) * int(order == "stream"))
                assert s["held"] == 2 * int(order == "stream")
                assert s["slots"] == int(order == "stream")
                assert s["tools"] == k and not s["conclusions"] and not s["usable"]
                assert s["weekly"] == s["short"] == k + (k + 1) * int(order == "meter")
            assert State(**run["end"]) == State(2, 470, 2, 2, 0, 3, 3, 0, 1, 1, None, True)
    assert set(data["interruptions"]) == {s + "-" + p for s in STAGES for p in STOPS}
    for key, by_provider in data["interruptions"].items():
        stage, point = key.split("-")
        assert tuple(by_provider) == PROVIDERS
        first = stage == "tool"
        ready = point in ("both", "done")
        billed = ready or point == "meter"
        delivered = ready or point == "stream"
        for pair in by_provider.values():
            early = State(**pair["restart"])
            late = State(**pair["end"])
            assert early.calls == (1 if first else 2)
            assert early.streams == int(delivered) + int(not first)
            assert early.meters == int(billed) + int(not first)
            assert early.held == 2 * int(not billed) and early.slots == int(not billed)
            assert early.short == 0
            assert early.weekly == int(not first) + (1 if first else 2) * int(billed)
            assert early.tools == int(not first or point == "done")
            assert early.conclusions == int(not first and point == "done")
            assert early.closed == late.closed == (None if ready else "restart")
            assert pair["committedAfter"] == (point == "both")
            assert pair["stream"] == ("duplicate" if delivered else "recorded")
            assert pair["meter"] == ("duplicate" if billed else "recorded")
            assert late.calls == late.streams == late.meters == (1 if first and not ready else 2)
            assert late.held == late.slots == 0
            assert late.tokens == (200 if first and not ready else 470)
            assert late.weekly == (1 if first and not ready else 3)
            assert late.short == 2 * int(first and ready)
            assert late.tools == int(ready or not first)
            assert late.conclusions == int(ready) and late.usable == ready


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("stage", STAGES)
def test_no_fallback_after_disconnection_even_with_full_late_wire(tmp_path, p, stage):
    with Review(tmp_path) as run:
        t = next(t for t in prepare(run, stage, "sent") if t.scope.provider == p)
        raw = reply(p, stage)

        def lost():
            yield raw[:100]
            raise OSError("no service")

        assert run.receive(t, lost(), 106) == "incomplete"
        assert run.state(p, 106).held == 2
        assert run.receive(t, [raw], 107) == "recorded"
        assert run.state(p, WEEK + 1).slots == 1
        assert run.meter(reading(t), WEEK + 1) == "recorded"
        assert run.meter(reading(t), WEEK + 1) == "duplicate"
        assert not run.apply(p, stage, control(p), WEEK + 1)
        assert not run.handoff(p, stage, control(p), WEEK + 1)
        s = run.state(p, WEEK + 1)
        assert s.held == s.short == s.weekly == s.slots == s.conclusions == 0
        assert s.closed == "interrupted" and s.tools == int(stage == "verdict")


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("stage", STAGES)
def test_full_wire_wrong_claim_counts_tokens_but_never_qualifies(tmp_path, p, stage):
    with Review(tmp_path) as run:
        t = next(t for t in prepare(run, stage, "sent") if t.scope.provider == p)
        raw = (
            verdict(p, disagree=True)
            if stage == "verdict"
            else wire(p, rows(p, name="not_the_tool"))
        )
        assert run.receive(t, [raw], 106) == "invalid"
        assert run.receive(t, [raw], 106) == "duplicate"
        assert run.meter(reading(t), 107) == "recorded"
        assert not run.apply(p, stage, control(p), 107)
        s = run.state(p, 107)
        assert s.tokens == (470 if stage == "verdict" else 200) and not s.usable
        assert s.closed == "invalid" and s.tools == int(stage == "verdict")
        assert run.receive(t, [reply(p, stage)], 107) == "conflict"
        assert run.state(p, 108) == s


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize(
    "change",
    [
        "model",
        "zero",
        "consent",
        "location",
        "tool",
        "account",
        "material",
        "clock",
        "unknown",
        "entitled",
    ],
)
@pytest.mark.parametrize("phase", ["dispatch", "calculate", "followup", "adopt"])
def test_recheck_cannot_be_undone_later(tmp_path, p, change, phase):
    auth = control(p)
    profile = auth.profile
    check = profile.checks[0]
    candidate = check.candidate
    changed = {
        "model": replace(
            profile, checks=(replace(check, candidate=replace(candidate, version="R2")),)
        ),
        "zero": replace(profile, zero_extra=None),
        "consent": consent(profile, send=False),
        "location": replace(profile, active=replace(profile.active, location="server")),
        "tool": replace(
            profile,
            checks=(
                replace(
                    check,
                    candidate=replace(
                        candidate, capabilities=candidate.capabilities - {"readonly-tool"}
                    ),
                ),
            ),
        ),
        "account": replace(profile, consent=replace(profile.active, account=2)),
        "unknown": alter(profile, weekly=Quota(None, 8, 1)),
        "entitled": alter(profile, entitled=False),
    }.get(change, profile)
    bad = replace(auth, profile=changed)
    if change == "material":
        bad = replace(auth, materials=(replace(SYNTHETIC, allowed=frozenset({"send"})),))
    now = DEADLINE if change == "clock" else 111
    with Review(tmp_path) as run:
        if phase != "dispatch":
            t = call(run, p, "tool", 101)
            deliver(run, t, "tool", "meter", 101)
        if phase in ("followup", "adopt"):
            assert run.apply(p, "tool", auth, 102)
        if phase == "adopt":
            second = call(run, p, "verdict", 103)
            deliver(run, second, "verdict", "stream", 103)
        target = "tool" if phase in ("dispatch", "calculate") else "verdict"
        test = run.handoff if phase in ("dispatch", "followup") else run.apply
        assert not test(p, target, bad, now)
        assert run.state(p, now).closed is not None
        assert not test(p, target, auth, now)
        assert not run.state(p, now).usable


@pytest.mark.parametrize("p", PROVIDERS)
def test_overspend_stops_only_matching_channel_and_preserves_actual(tmp_path, p):
    with Review(tmp_path) as run:
        for current in PROVIDERS:
            t = call(run, current, "tool", 101)
            raw = reply(current, "tool")
            assert run.receive(t, [raw], 101) == "recorded"
            assert run.meter(replace(reading(t), units=3 if current == p else 1), 101) == "recorded"
            assert run.apply(current, "tool", control(current), 101) == (current != p)
            r = run.state(current, 101)
            assert r.short == r.weekly == (3 if current == p else 1)
            assert r.closed == ("overrun" if current == p else None)


@pytest.mark.parametrize("p", PROVIDERS)
def test_weekly_shrink_uses_metered_units_not_only_single_ask(tmp_path, p):
    with Review(tmp_path) as run:
        t = call(run, p, "tool", 101)
        deliver(run, t, "tool", "stream", 102)
        assert run.apply(p, "tool", control(p), 103)
        permit = control(p)
        reduced = replace(permit, profile=alter(permit.profile, weekly=Quota(11, 8, 1)))
        assert not run.handoff(p, "verdict", reduced, 120)
        assert not run.handoff(p, "verdict", permit, 121)
        assert run.state(p, 121) == State(1, 200, 1, 1, 0, 0, 1, 0, 1, 0, "cap", False)


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("kind", ["meter", "reference", "stream", "other-turn"])
def test_later_conflicts_do_not_overwrite_or_unlock(tmp_path, p, kind):
    with Review(tmp_path) as run:
        first = call(run, p, "tool", 100)
        deliver(run, first, "tool", "stream", 100)
        assert run.apply(p, "tool", control(p), 101)
        second = call(run, p, "verdict", 102)
        if kind == "other-turn":
            assert (
                run.meter(replace(reading(second), reference=reading(first).reference), 103)
                == "conflict"
            )
            assert run.state(p, 103).held == 2
            assert run.meter(reading(second), 103) == "recorded"
            assert run.receive(second, [reply(p, "verdict")], 103) == "recorded"
        else:
            deliver(run, second, "verdict", "stream", 103)
            assert run.apply(p, "verdict", control(p), 103)
            if kind == "stream":
                assert run.receive(second, [verdict(p, disagree=True)], 103) == "conflict"
            else:
                bad = replace(
                    reading(second), **({"units": 1} if kind == "meter" else {"reference": 99})
                )
                assert run.meter(bad, 103) == "conflict"
        assert run.meter(reading(second), 104) == "duplicate"
        assert run.receive(second, [reply(p, "verdict")], 104) == "duplicate"
        assert not run.apply(p, "verdict", control(p), 104)
        s = run.state(p, 104)
        assert not s.usable and s.conclusions == int(kind != "other-turn")
        assert s.closed == ("stream-conflict" if kind == "stream" else "meter-conflict")
        assert s.short == s.weekly == 3 and s.held == 0 and s.tokens == 470 and s.tools == 1


@pytest.mark.parametrize("p", PROVIDERS)
def test_restore_never_inherits_or_rebinds_handoff_and_does_not_save_text(tmp_path, p):
    restored = tmp_path / "restored"
    restored.mkdir()
    with Review(tmp_path) as run:
        t = call(run, p, "tool", 100)
        stream = reply(p, "tool")
        assert run.receive(t, [stream], 100) == "recorded"
        run.restore(restored)
        with Review(restored) as copy:
            for old in [t, replace(t, copy=copy._ledger._scope)]:
                with pytest.raises(Blocked):
                    copy.receive(old, [stream], 100)
                with pytest.raises(Blocked):
                    copy.meter(reading(old), 100)
            assert copy.state(p, 101).closed == "stopped"
            assert not copy.apply(p, "tool", control(p), 101)
            assert all(copy.handoff(x, "tool", control(x), 101) is None for x in PROVIDERS)
        for wrong in (
            replace(t, copy="wrong"),
            replace(t, operation=t.operation + "a"),
            replace(t, number=t.number + 1),
            replace(t, pin=Pin(t.pin.model, "R2")),
            replace(t, scope=replace(t.scope, account=2)),
            replace(t, sent=99),
        ):
            with pytest.raises(Blocked):
                run.receive(wrong, [stream], 100)
            with pytest.raises(Blocked):
                run.meter(reading(wrong), 100)
        assert run.meter(reading(t), 100) == "recorded" and run.apply(p, "tool", control(p), 100)
        second = call(run, p, "verdict", 101)
        deliver(run, second, "verdict", "stream", 101)
        assert run.apply(p, "verdict", control(p), 101)
    for db in tmp_path.rglob("*.sqlite"):
        raw = db.read_bytes()
        for item in (
            b"B-SIX/v1",
            b"recheck_costs",
            b"system_fingerprint",
            b"excessBp",
            b"grossBp",
            b"verdict-1",
            b"tool-1",
            b"function_call_arguments",
        ):
            assert item not in raw


@pytest.mark.parametrize("p", PROVIDERS)
def test_receiving_does_not_block_revocation_and_old_writer_is_fenced(tmp_path, p):
    with Review(tmp_path) as a, Review(tmp_path) as b:
        t = call(a, p, "tool", 101)
        raw = reply(p, "tool")

        def chunks():
            yield raw[:25]
            b.stop(102, p)
            yield raw[25:]

        assert a.receive(t, chunks(), 103) == "recorded"
        assert a.meter(reading(t), 104) == "recorded"
        assert not a.apply(p, "tool", control(p), 104)
        assert a.state(p, 104).closed == "revoked" and a.state(p, 104).tokens == 200
        b.recover(105)
        with pytest.raises(Blocked):
            a.meter(reading(t), 105)
        with pytest.raises(Blocked):
            a.handoff(p, "tool", control(p), 105)
        with pytest.raises(ValueError):
            b.state(p, 104)
        assert not b.handoff(p, "verdict", control(p), 106)


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("stage", STAGES)
def test_race_for_two_channels_of_proof_and_duplicate_handoff(tmp_path, p, stage):
    def compete(action):
        gate = Barrier(2, timeout=10)

        def invoke(_):
            with Review(tmp_path) as other:
                gate.wait()
                return action(other)

        with ThreadPoolExecutor(2) as executor:
            return tuple(executor.map(invoke, range(2)))

    with Review(tmp_path) as run:
        if stage == "verdict":
            first = call(run, p, "tool", 100)
            deliver(run, first, "tool", "stream", 100)
            assert run.apply(p, "tool", control(p), 100)
        hands = compete(lambda r: r.handoff(p, stage, control(p), 101))
        (ticket,) = [t for t in hands if t]
        assert sorted(compete(lambda r: r.receive(ticket, [reply(p, stage)], 102))) == [
            "duplicate",
            "recorded",
        ]
        assert sorted(compete(lambda r: r.meter(reading(ticket), 103))) == ["duplicate", "recorded"]
        assert sum(compete(lambda r: r.apply(p, stage, control(p), 104))) == 1
        state = run.state(p, 104)
        assert state.calls == state.streams == state.meters == 1 + int(stage == "verdict")
        assert state.tools == 1 and state.conclusions == int(stage == "verdict")
        assert state.tokens == (470 if stage == "verdict" else 200)


def test_never_reuse_a_foreign_receipt_after_takeover(tmp_path):
    with Review(tmp_path) as first, Review(tmp_path) as next_one:
        t = call(first, "openai", "tool", 100)

        def while_in_flight():
            raw = reply("openai", "tool")
            yield raw[:61]
            next_one.recover(101)
            yield raw[61:]

        with pytest.raises(Blocked):
            first.receive(t, while_in_flight(), 102)
        assert next_one.state("openai", 102).closed == "restart"
        assert next_one.state("openai", 102).tokens == 0
        assert next_one.receive(t, [reply("openai", "tool")], 102) == "recorded"
        assert next_one.meter(reading(t), 102) == "recorded"
        assert not next_one.apply("openai", "tool", control("openai"), 102)
        assert next_one.state("openai", 102).tokens == 200
        with pytest.raises(Blocked):
            next_one.handoff("openai", json.loads('"invalid"'), control("openai"), 102)


@pytest.mark.parametrize("p", PROVIDERS)
@pytest.mark.parametrize("point", ["tool", "between", "verdict"])
def test_protocol_version_drift_is_detected_without_storing_any_request(
    tmp_path, p, point, monkeypatch
):
    from services.research import p2_reconcile

    with Review(tmp_path) as run:
        t = call(run, p, "tool", 101)
        deliver(run, t, "tool", "stream", 102)
        if point != "tool":
            assert run.apply(p, "tool", control(p), 103)
        if point == "verdict":
            t = call(run, p, "verdict", 104)
            deliver(run, t, "verdict", "stream", 105)
        original = p2_reconcile.request

        def drift(provider, result):
            return {**original(provider, result), "extra": "must not apply"}

        monkeypatch.setattr(p2_reconcile, "request", drift)
        if point == "between":
            assert not run.handoff(p, "verdict", control(p), 106)
        else:
            assert not run.apply(p, point, control(p), 106)
        assert run.state(p, 106).closed == "protocol"
        assert not run.state(p, 106).usable
