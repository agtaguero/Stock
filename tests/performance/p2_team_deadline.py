"""End-to-end OFFLINE proof of two cloud roles and two strict team cutoffs."""

import argparse
import json
from dataclasses import asdict, dataclass, replace
from datetime import timedelta
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal

from packages.contracts.pilot_research import CloudProvider
from services.research.p2_director import Filing, Version
from services.research.p2_reconcile import Permission
from services.research.p2_reservations import Ticket
from services.research.p2_team_deadline import JOBS, T1, T2, USE, WAIT, Aim, TeamReview
from tests.performance.p2_director import (
    ABC,
    APPROVED,
    BUDGET,
    HEAD,
    NOW,
    THIS,
    B,
    Case,
    fresh,
    old,
)
from tests.performance.p2_reconcile import control, reading, reply
from tests.performance.p2_routing import approved

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/team-deadline.json"
TIMES = (158, 159, 160, None)
type Moment = int | None
type Pair = tuple[Moment, Moment]
type Previous = Literal["valid", "expired", "revoked", "missing"]
MANAGER = ABC[1]


def grant(p: CloudProvider) -> Permission:
    seed = control(p)
    return replace(seed, profile=approved(seed.profile.directory, (dict(JOBS)[p],)))


def prepare(run: TeamReview) -> dict[CloudProvider, Ticket]:
    for p, _ in JOBS:
        g = grant(p)
        t = run.handoff(p, "tool", g, 101)
        if (
            not t
            or run.receive(t, (reply(p, "tool"),), 101) != "recorded"
            or run.meter(reading(t), 101) != "recorded"
            or not run.apply(p, "tool", g, 101)
        ):
            raise AssertionError((p, "tool", run.state(p, 101)))
    issued = {}
    for p, _ in JOBS:
        t = run.handoff(p, "verdict", grant(p), 105)
        if not t:
            raise AssertionError((p, "verdict", run.state(p, 105)))
        issued[p] = t
    return issued


def evidence(run: TeamReview, t: Ticket, kind: int, at: int) -> None:
    def post():
        if kind == 0:
            return run.receive(t, (reply(t.scope.provider, "verdict"),), at)
        return run.meter(reading(t), at)

    if (post(), post()) != ("recorded", "duplicate"):
        raise AssertionError("第二次相同凭据必须去重")


@dataclass(frozen=True, slots=True)
class Trial:
    research: Pair = (158, 158)
    dissent: Pair = (158, 158)
    extra: Pair = (120, 121)
    sign: Aim | None = "cash"
    foreign: bool = False
    prior: Previous = "valid"
    budget: Previous = "valid"
    director: Moment = T2 - 1
    change: Literal["none", "stop", "withdraw", "restart", "comparison", "remove", "expiry"] = (
        "none"
    )


def previous(v: Version, condition: Previous) -> Version | None:
    if condition == "missing":
        return None
    if condition == "expired":
        return replace(v, until=NOW)
    if condition == "revoked":
        return replace(v, revoked_at=NOW)
    return v


def extra_cases() -> dict[str, Trial]:
    missed = Trial(dissent=(158, 159))
    return {
        "base": Trial(),
        "renew": Trial(sign="renew"),
        "none": Trial(sign=None),
        "foreign": Trial(foreign=True),
        "missing": replace(missed, prior="missing"),
        "expired": replace(missed, prior="expired"),
        "revoked": replace(missed, prior="revoked"),
        "lateMeter": Trial(dissent=(158, 180)),
        "restart": Trial(dissent=(158, 180), change="restart"),
        "emptyComparison": Trial(extra=(None, None)),
        "onlyComparison": Trial(research=(None, None), dissent=(None, None)),
        "comparison": Trial(change="comparison"),
        "remove": Trial(change="remove"),
        "withdraw": Trial(change="withdraw"),
        "expiry": Trial(change="expiry"),
        "stop": Trial(change="stop"),
        "director": Trial(director=T2),
        "dual": replace(missed, director=None),
        "budget": Trial(budget="expired", director=T2),
    }


def simulate(path: Path, trial: Trial) -> dict:
    with TeamReview(path, MANAGER) as run:
        return replay(run, trial)


def replay(run: TeamReview, trial: Trial) -> dict:
    issued = prepare(run)
    events: dict[int, list[tuple[CloudProvider, int]]] = {}
    for (p, _), clocks in zip(JOBS, (trial.research, trial.dissent, trial.extra), strict=True):
        for k, stamp in enumerate(clocks):
            if stamp is not None:
                events.setdefault(stamp, []).append((p, k))

    def snapshot(at: int) -> list[dict]:
        return [asdict(run.state(p, at)) for p, _ in JOBS]

    # Do not consult future timestamps when deciding whether a signature is ready.
    ready: dict[CloudProvider, int] = {}
    candidate = None
    response = "waiting"
    before = []
    cutoff = []
    for at in sorted(set(events) | {158, 159, T1, T1 + 1, 180, 181}):
        if at == T1 and trial.change == "restart":
            run.recover(at)
        if at == 180:
            if trial.change == "stop":
                run.stop(at)
            if trial.change == "withdraw":
                run.stop(at, "deepseek")
        for p, k in events.get(at, ()):
            evidence(run, issued[p], k, at)
            if run.apply(p, "verdict", grant(p), at):
                ready[p] = at
        if at == 158:
            if trial.change == "comparison":
                run.stop(at, "qwen")
            if trial.change == "remove":
                run.stop(at, "deepseek")
        if candidate is None and "openai" in ready and "deepseek" in ready:
            candidate = max(ready["openai"], ready["deepseek"]) + WAIT
        if candidate == at:
            actor = replace(MANAGER) if trial.foreign else MANAGER
            response = run.sign(actor, trial.sign, grant("openai"), grant("deepseek"), at)
        if at == T1 - 1:
            before = snapshot(at)
        if at == T1:
            cutoff = snapshot(at)
            revealed = run.publish(at)
    dissent = grant("deepseek")
    if trial.change == "expiry":
        dissent = replace(dissent, profile=replace(dissent.profile, until=USE))
    note, b, checks = run.handover(
        APPROVED,
        previous(old(MANAGER, B), trial.prior),
        USE,
        analyst=grant("openai"),
        counter=dissent,
    )
    if (note.at, note.aim) != (revealed.at, revealed.aim):
        raise AssertionError("T1 后不得回填封存")
    proposal = Filing(
        previous(old(HEAD, BUDGET), trial.budget),
        replace(fresh(HEAD, BUDGET), sealed=THIS.director + timedelta(seconds=trial.director - T2))
        if trial.director is not None
        else "timeout",
    )
    decision = Case(chief=proposal, b=b, checks=checks).run()
    cash = decision.result.limited.cash if decision.result else None
    if cash is not None and cash.denominator != 1:
        raise AssertionError("本次目标按整基点保存")
    return dict(
        times=[*trial.research, *trial.dissent],
        ready=[ready.get(p) for p, _ in JOBS],
        signature=candidate,
        response=response,
        seal=asdict(note),
        manager=asdict(decision.teams[1]) if decision.teams else None,
        chief=asdict(decision.chief),
        held=decision.active_hold,
        blocked=decision.blocked,
        cashBp=int(cash) if cash is not None else None,
        before=before,
        cutoff=cutoff,
        final=snapshot(USE),
    )


def enumerate_runs() -> dict:
    states: list[dict] = []
    outcomes: list[dict] = []
    matrix: list[dict] = []
    variants: dict[str, dict] = {}

    def index(items: list[dict], item: dict) -> int:
        if item not in items:
            items.append(item)
        return items.index(item)

    def record(v: Trial) -> dict:
        with TemporaryDirectory() as tmp:
            data = simulate(Path(tmp), v)
        times = data.pop("times")
        ready = data.pop("ready")
        receipts = [
            [index(states, s) for s in data.pop(name)] for name in ("before", "cutoff", "final")
        ]
        return dict(times=times, ready=ready, outcome=index(outcomes, data), receipts=receipts)

    for a, b, c, d in product(TIMES, repeat=4):
        matrix.append(record(Trial((a, b), (c, d))))
    for name, v in extra_cases().items():
        variants[name] = dict(**record(v), comparison=list(v.extra), director=v.director)
    return dict(
        title="B-SIX/DEADLINE-1",
        synthetic=True,
        base=(THIS.team - timedelta(seconds=T1)).isoformat(),
        wait=WAIT,
        team=T1,
        director=T2,
        use=USE,
        jobs=[list(t) for t in JOBS],
        samples=[T1 - 1, T1, USE],
        states=states,
        outcomes=outcomes,
        variants=variants,
        matrix=matrix,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    options = parser.parse_args()
    observed = enumerate_runs()
    if options.write:
        OUT.write_text(
            json.dumps(observed, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
        )
    if json.loads(OUT.read_text(encoding="utf-8")) != observed:
        raise SystemExit("封存样本与账本复验不符")
    print("B-SIX/DEADLINE-1", len(observed["matrix"]), len(observed["variants"]))


if __name__ == "__main__":
    main()
