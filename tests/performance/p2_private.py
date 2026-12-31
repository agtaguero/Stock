"""Replay two plans, two same-named topics, three teams, a handover and one relay."""

import argparse
import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from services.foundation.rehearsal import second
from services.research.p2_private import TEAMS, Assessment, Desk, Response, Room, Team, Ticket, Use

OUTPUT = Path("docs/evidence/p2/private.json")
T0 = datetime(2026, 12, 28, 1, 30, tzinfo=UTC)
A = Desk(1, "A", 1, 1)
B = Desk(1, "B", 1, 1)
C = Desk(1, "C", 1, 1)
OTHER_PLAN = Desk(2, "A", 1, 1)
OTHER_TOPIC = Desk(1, "A", 1, 2)
OLD = Desk(1, "B", 1, 2)
NEW = Desk(1, "B", 2, 3)
SIGNAL = "用户摘要仅供复查"
LEDGERS: tuple[dict[Team, tuple[int, int]], ...] = (
    {"A": (12800, 5), "B": (-4500, 8), "C": (0, 2)},
    {"A": (-1000, 4), "B": (600, 6), "C": (700, 5)},
    {"A": (1300, 5), "B": (-300, 4), "C": (0, 3)},
)


def at(s: int = 0) -> datetime:
    return T0 + timedelta(seconds=s)


def require(ok: bool):
    if not ok:
        raise RuntimeError("团队隔离复查与预期不符")


def denied(fn: Callable, *args) -> bool:
    try:
        fn(*args)
    except PermissionError:
        return True
    raise RuntimeError("本次读取本应被拒绝")


def seed(r: Room):
    for plan, topic in ((1, 1), (2, 1), (1, 2)):
        r.open_topic(plan, topic, at(), at(60))
    for d, raw in (
        (A, "甲仅供甲组"),
        (A, "甲的第二条"),
        (B, "乙仅供乙组"),
        (OTHER_PLAN, "丙材料"),
        (OTHER_TOPIC, "丁材料"),
        (OLD, "戊材料"),
    ):
        r.add_note(d, raw, at(1))
    r.add_note(Desk(1, "C", 1, 2), "己材料", at(1))


def probes(r: Room, other: Room) -> dict:
    tickets = r.switch(1, A, at(2))
    require(r.use(tickets[Use.READ], A, Use.READ, at(2)).numbers == (1, 2))
    require(r.use(tickets[Use.CACHE], A, Use.CACHE, at(2)).numbers == (1, 2))
    require(r.use(tickets[Use.SEARCH], A, Use.SEARCH, at(2), "甲").numbers == (1, 2))
    targets = {
        "team": B,
        "plan": OTHER_PLAN,
        "topic": OTHER_TOPIC,
        "term": Desk(1, "A", 2, 1),
        "absent": Desk(2, "A", 2, 9),
    }
    table = {}
    for op in Use:

        def refuse(ticket: Ticket, desk: Desk, op: Use = op) -> bool:
            return denied(r.use, ticket, desk, op, at(2), "甲" if op is Use.SEARCH else "")

        table[op.value] = {name: refuse(tickets[op], dest) for name, dest in targets.items()}
        table[op.value]["purpose"] = {
            other_op.value: refuse(tickets[other_op], A) for other_op in Use if op is not other_op
        }
        table[op.value]["new"] = refuse(Ticket(), A)
    # A second connection replaces the first seat. Simulate a stale background window.
    fresh = other.switch(1, B, at(3))
    for op in Use:
        table[op.value]["old"] = denied(
            r.use, tickets[op], A, op, at(3), "甲" if op is Use.SEARCH else ""
        )
    require(other.use(fresh[Use.LOG], B, Use.LOG, at(3)) == Response())
    require(other.use(fresh[Use.CACHE], B, Use.CACHE, at(3)) == Response())
    require(other.use(fresh[Use.SEARCH], B, Use.SEARCH, at(3), "甲") == Response())
    require(other.use(fresh[Use.EXPORT], B, Use.EXPORT, at(3)).notes == ("乙仅供乙组",))
    require(other.use(fresh[Use.READ], B, Use.READ, at(3)).notes == ("乙仅供乙组",))
    require(other.use(fresh[Use.CACHE], B, Use.CACHE, at(3)).notes == ("乙仅供乙组",))
    require(
        other.use(fresh[Use.LOG], B, Use.LOG, at(3)).actions
        == ("log", "cache", "search", "export", "read", "cache")
    )
    return table


def limited(r: Room) -> dict:
    key = r.switch(2, B, at(4), limit=3)[Use.SEARCH]
    child = r.delegate(key, B, Use.SEARCH, 2, at(4))
    denied(r.delegate, child, B, Use.SEARCH, 1, at(4))
    denied(r.use, child, B, Use.READ, at(4))
    denied(r.use, child, A, Use.SEARCH, at(4), "甲")
    require(r.use(key, B, Use.SEARCH, at(4), "乙").numbers == (1,))
    denied(r.use, key, B, Use.SEARCH, at(4), "乙")
    results = [r.use(child, B, Use.SEARCH, at(4), "乙").numbers for _ in range(2)]
    require(results == [(1,), (1,)])
    denied(r.use, child, B, Use.SEARCH, at(4), "乙")
    return dict(granted=3, retained=1, delegated=2, extra=0)


def review(rows: tuple[Assessment, ...]) -> dict:
    return dict(
        comparableAB=all(a.comparable for a in rows[:2]),
        seats=[
            dict(
                team=a.team,
                term=a.term,
                sealed=None if a.sealed is None else a.sealed - second(T0),
                independent=a.comparable,
                netFen=a.net_fen,
                feeFen=a.fee_fen,
                relay=[
                    dict(source=e.source, start=e.at - second(T0), end=e.until - second(T0))
                    for e in a.exposures
                ],
            )
            for a in rows
        ],
    )


def replay(folder: Path, clone: Path) -> dict:
    with Room(folder) as r, Room(folder) as other:
        seed(r)
        table = probes(r, other)
        child = limited(r)
        a = r.switch(3, A, at(5))[Use.READ]
        b = other.switch(4, B, at(5))[Use.READ]
        require(not other.inbox(b, B, at(5)))
        r.seal(A, at(10))
        other.intervene(B, "A", SIGNAL, at(12))
        r.intervene(B, "A", SIGNAL, at(12))
        require(not r.inbox(a, A, at(12)))
        require([x.summary for x in other.inbox(b, B, at(12))] == [SIGNAL])
        require(other.use(b, B, Use.READ, at(12)).notes == ("乙仅供乙组",))
        r.restore(clone)
        with Room(clone) as backup:
            denied(backup.use, b, B, Use.READ, at(12))
            restored = backup.switch(4, B, at(12))
            require(backup.use(restored[Use.CACHE], B, Use.CACHE, at(12)) == Response())
            require([x.summary for x in backup.inbox(restored[Use.READ], B, at(12))] == [SIGNAL])
    with Room(folder) as r, Room(folder) as other:
        denied(r.use, b, B, Use.READ, at(12))
        r.seal(B, at(26))
        for i, team in enumerate(TEAMS):
            r.seal(Desk(1, team, 1, 2), at(30 + i))
        old = other.switch(5, OLD, at(33))
        require(other.use(old[Use.READ], OLD, Use.READ, at(33)).numbers == (1,))
        r.handover(1, "B", 1, at(35))
        for op in Use:
            table[op.value]["handover"] = denied(
                other.use, old[op], OLD, op, at(35), "戊" if op is Use.SEARCH else ""
            )
        denied(r.switch, 5, OLD, at(35))
        r.open_topic(1, 3, at(36), at(96))
        successor = r.switch(5, NEW, at(36))
        require(r.use(successor[Use.CACHE], NEW, Use.CACHE, at(36)) == Response())
        require(r.use(successor[Use.EXPORT], NEW, Use.EXPORT, at(36)) == Response())
        require(not r.inbox(successor[Use.READ], NEW, at(36)))
        for i, team in enumerate(TEAMS):
            desk = NEW if team == "B" else Desk(1, team, 1, 3)
            r.add_note(desk, "本课题独立草稿", at(40 + i))
            r.seal(desk, at(40 + i))
        denied(r.close_topic, 1, 1, at(59), LEDGERS[0])
        first = [
            r.close_topic(1, k, at(t), ledger)
            for k, (t, ledger) in enumerate(zip((60, 60, 96), LEDGERS, strict=True), 1)
        ]
    with Room(folder) as r:
        repeated = [r.close_topic(1, k, at(96), ledger) for k, ledger in enumerate(LEDGERS, 1)]
        require(repeated == first)
    rows = [review(t) for t in first]
    return dict(
        version="TEAM-2.2/1",
        probes=table,
        budget=child,
        checks=dict(
            denied=sum(
                sum(value.values()) if isinstance(value, dict) else value
                for row in table.values()
                for value in row.values()
            ),
            emptyCache=True,
            ownExport=True,
            filteredLog=True,
            restored=True,
            idempotent=True,
        ),
        tasks=rows,
        totals=dict(
            netFen=sum(x.net_fen for row in first for x in row),
            feeFen=sum(x.fee_fen for row in first for x in row),
            absent=sum(x.sealed is None for row in first for x in row),
            strictAB=sum(t["comparableAB"] for t in rows),
        ),
    )


def report() -> dict:
    with TemporaryDirectory() as folder, TemporaryDirectory() as clone:
        return replay(Path(folder), Path(clone))


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    data = report()
    raw = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if parser.parse_args().write:
        OUTPUT.write_text(raw, encoding="utf-8")
    if OUTPUT.read_text(encoding="utf-8") != raw:
        raise SystemExit("团队隔离存档不符")
    print(data["version"], data["checks"], data["totals"])


if __name__ == "__main__":
    run()
