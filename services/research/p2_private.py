"""Team isolation rehearsal. Only the trusted local coordinator owns the database.

The worker-facing operation is use(), with an opaque ticket already bound to a
topic and one purpose. Opening a station, recording a user intervention and
sealing the assessment belong to the coordinator and are not model commands.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from datetime import datetime
from enum import StrEnum
from pathlib import Path
from typing import Literal
from uuid import uuid4

from services.foundation.rehearsal import RestorableStore, second

type Team = Literal["A", "B", "C"]
TEAMS: tuple[Team, ...] = ("A", "B", "C")


class Use(StrEnum):
    READ = "read"
    SEARCH = "search"
    CACHE = "cache"
    LOG = "log"
    EXPORT = "export"


def _number(n: object, upper: int = 10000) -> bool:
    return type(n) is int and 1 <= n <= upper


def _text(s: str, size: int) -> bool:
    return type(s) is str and 0 < len(s) <= size and s == s.strip() and s.isprintable()


def _permit(ok: bool) -> None:
    if not ok:
        # Do not distinguish a missing target from another team's data.
        raise PermissionError("当前席位不能进行此项操作")


@dataclass(frozen=True, slots=True)
class Desk:
    plan: int
    team: Team
    term: int
    topic: int

    def __post_init__(self):
        if (
            type(self.team) is not str
            or self.team not in TEAMS
            or not all(_number(i) for i in (self.plan, self.term, self.topic))
        ):
            raise ValueError("须使用演练内的计划、团队、任期和课题")

    @property
    def key(self) -> tuple[int, str, int, int]:
        return self.plan, self.team, self.term, self.topic


class Ticket:
    """Identity only. A newly constructed or deserialized ticket confers no rights."""

    __slots__ = ()


@dataclass(frozen=True, slots=True)
class _Grant:
    station: int
    lease: str
    desk: Desk
    operation: Use
    child: str = ""


@dataclass(frozen=True, slots=True)
class Response:
    # Private data stays in the requesting context. Search returns matching
    # local ordinals only. Neither search terms nor note text go to logs.
    numbers: tuple[int, ...] = ()
    notes: tuple[str, ...] = field(default=(), repr=False)
    actions: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Relay:
    source: Team
    recipient: Team
    at: int
    until: int
    summary: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Assessment:
    team: Team
    term: int
    sealed: int | None
    exposures: tuple[Relay, ...]
    net_fen: int
    fee_fen: int

    @property
    def comparable(self) -> bool:
        return self.sealed is not None and not self.exposures


# All lookups constrain the full coordinate, even for cache hits and counts.
_WHERE = "plan=? AND team=? AND term=? AND topic=?"
_SCOPE = "plan INTEGER, team TEXT, term INTEGER, topic INTEGER"
_KEY = "plan,team,term,topic"


class Room(RestorableStore):
    _name = "private-rehearsal.sqlite"
    _app_id = 0x47504332
    _tables = {
        "term": "CREATE TABLE term (plan INTEGER,team TEXT,version INTEGER NOT NULL,PRIMARY KEY(plan,team)) STRICT",
        "task": f"""CREATE TABLE task ({_SCOPE},opened INTEGER NOT NULL,deadline INTEGER NOT NULL,
            sealed INTEGER,net INTEGER,fee INTEGER,PRIMARY KEY({_KEY}),UNIQUE(plan,topic,team)) STRICT""",
        "station": f"""CREATE TABLE station (id INTEGER PRIMARY KEY,lease TEXT NOT NULL,
            {_SCOPE}) STRICT""",
        "budget": """CREATE TABLE budget (lease TEXT,operation TEXT,child TEXT,remaining INTEGER NOT NULL CHECK(remaining>=0),
            PRIMARY KEY(lease,operation,child)) STRICT""",
        "note": f"""CREATE TABLE note ({_SCOPE},serial INTEGER,body TEXT NOT NULL,
            PRIMARY KEY({_KEY},serial)) STRICT""",
        "cache": f"""CREATE TABLE cache ({_SCOPE},serial INTEGER,body TEXT NOT NULL,
            PRIMARY KEY({_KEY},serial)) STRICT""",
        "audit": f"""CREATE TABLE audit ({_SCOPE},serial INTEGER,operation TEXT NOT NULL,
            PRIMARY KEY({_KEY},serial)) STRICT""",
        "relay": f"""CREATE TABLE relay ({_SCOPE},source TEXT,at INTEGER NOT NULL,
            summary TEXT NOT NULL,PRIMARY KEY({_KEY},source,at)) STRICT""",
    }

    def __init__(self, folder: Path):
        super().__init__(folder)
        self._tickets: dict[Ticket, _Grant] = {}

    @contextmanager
    def _at(self, at: datetime) -> Iterator[sqlite3.Connection]:
        # A request rejected at the deadline must not make the previous second
        # usable again. Retain the controller's time, undo all other changes.
        denied = None
        with super()._at(at) as db:
            db.execute("SAVEPOINT work")
            try:
                yield db
            except (PermissionError, ValueError) as exc:
                db.execute("ROLLBACK TO work")
                denied = exc
            db.execute("RELEASE work")
        if denied is not None:
            raise denied

    @staticmethod
    def _disable(db: sqlite3.Connection) -> None:
        for table in ("budget", "station", "cache"):
            db.execute(f"DELETE FROM {table}")

    def open_topic(self, plan: int, topic: int, at: datetime, until: datetime) -> None:
        end = second(until)
        if not _number(plan) or not _number(topic) or not second(at) < end <= second(at) + 86400:
            raise ValueError("计划、课题或演练期限无效")
        with self._at(at) as db:
            if db.execute("SELECT 1 FROM task WHERE plan=? AND topic=?", (plan, topic)).fetchone():
                raise ValueError("已冻结的课题不能重开")
            for team in TEAMS:
                db.execute("INSERT OR IGNORE INTO term VALUES(?,?,1)", (plan, team))
                db.execute(
                    """INSERT INTO task SELECT plan,team,version,?,?,?,NULL,NULL,NULL
                    FROM term WHERE plan=? AND team=?""",
                    (topic, second(at), end, plan, team),
                )

    @staticmethod
    def _task(db: sqlite3.Connection, desk: Desk, stamp: int) -> sqlite3.Row:
        _permit(type(desk) is Desk)
        row = db.execute(
            f"""SELECT * FROM task WHERE {_WHERE} AND deadline>?
            AND term=(SELECT version FROM term WHERE plan=? AND team=?)""",
            (*desk.key, stamp, desk.plan, desk.team),
        ).fetchone()
        _permit(row is not None)
        return row

    @contextmanager
    def _writing(self, desk: Desk, at: datetime) -> Iterator[sqlite3.Connection]:
        with self._at(at) as db:
            _permit(self._task(db, desk, second(at))["sealed"] is None)
            yield db

    def add_note(self, desk: Desk, text: str, at: datetime) -> None:
        if not _text(text, 512):
            raise ValueError("演练笔记格式无效")
        with self._writing(desk, at) as db:
            n = db.execute(f"SELECT count(*) FROM note WHERE {_WHERE}", desk.key).fetchone()[0]
            _permit(n < 32)
            db.execute("INSERT INTO note VALUES(?,?,?,?,?,?)", (*desk.key, n + 1, text))
            db.execute(f"DELETE FROM cache WHERE {_WHERE}", desk.key)

    def intervene(self, desk: Desk, source: Team, summary: str, at: datetime) -> None:
        """Record only the summary supplied by the user, without fetching the source's text."""
        if type(source) is not str or source not in TEAMS or not _text(summary, 120):
            raise ValueError("转述方或摘要格式无效")
        with self._writing(desk, at) as db:
            _permit(source != desk.team)
            prior = db.execute(
                f"SELECT summary FROM relay WHERE {_WHERE} AND source=? AND at=?",
                (*desk.key, source, second(at)),
            ).fetchone()
            if prior:
                if prior[0] != summary:
                    raise ValueError("同一时刻的转述已有不同记录")
                return
            _permit(
                db.execute(f"SELECT count(*) FROM relay WHERE {_WHERE}", desk.key).fetchone()[0]
                < 32
            )
            db.execute(
                "INSERT INTO relay VALUES(?,?,?,?,?,?,?)", (*desk.key, source, second(at), summary)
            )

    def seal(self, desk: Desk, at: datetime) -> None:
        with self._writing(desk, at) as db:
            _permit(bool(db.execute(f"SELECT 1 FROM note WHERE {_WHERE}", desk.key).fetchone()))
            db.execute(f"UPDATE task SET sealed=? WHERE {_WHERE}", (second(at), *desk.key))

    @staticmethod
    def _detach(db: sqlite3.Connection, station: int) -> None:
        db.execute(
            "DELETE FROM budget WHERE lease IN (SELECT lease FROM station WHERE id=?)", (station,)
        )
        db.execute("DELETE FROM station WHERE id=?", (station,))

    def handover(self, plan: int, team: Team, previous: int, at: datetime) -> None:
        """Old work stays with the old term. A successor can only enter new topics."""
        if not (_number(plan) and type(team) is str and team in TEAMS and _number(previous)):
            raise ValueError("演练交接范围无效")
        with self._at(at) as db:
            _permit(
                previous < 10000
                and db.execute(
                    "UPDATE term SET version=version+1 WHERE plan=? AND team=? AND version=?",
                    (plan, team, previous),
                ).rowcount
                == 1
            )
            for row in db.execute(
                "SELECT id FROM station WHERE plan=? AND team=?", (plan, team)
            ).fetchall():
                self._detach(db, row[0])
            db.execute("DELETE FROM cache WHERE plan=? AND team=?", (plan, team))
        self._tickets = {
            k: v for k, v in self._tickets.items() if (v.desk.plan, v.desk.team) != (plan, team)
        }

    def switch(
        self, station: int, desk: Desk | None, at: datetime, *, limit: int = 8
    ) -> dict[Use, Ticket]:
        """Trusted UI switch. One station across all controllers. Close before trying to open."""
        _permit(_number(station, 32))
        lease = ""
        with self._at(at) as db:
            self._detach(db, station)
            if desk is not None:
                # A failed selection must leave a blank station, not the old seat.
                try:
                    _permit(_number(limit, 32))
                    self._task(db, desk, second(at))
                except PermissionError:
                    pass
                else:
                    lease = uuid4().hex
                    db.execute(
                        "INSERT INTO station VALUES(?,?,?,?,?,?)", (station, lease, *desk.key)
                    )
                    db.executemany(
                        "INSERT INTO budget VALUES(?,?,?,?)",
                        [(lease, action.value, "", limit) for action in Use],
                    )
        self._tickets = {k: v for k, v in self._tickets.items() if v.station != station}
        if desk is None:
            return {}
        _permit(bool(lease))
        issued = {action: Ticket() for action in Use}
        for action, ticket in issued.items():
            self._tickets[ticket] = _Grant(station, lease, desk, action)
        return issued

    def _consume(
        self,
        db: sqlite3.Connection,
        ticket: Ticket,
        desk: Desk,
        operation: Use,
        at: datetime,
        n: int = 1,
    ) -> _Grant:
        _permit(type(ticket) is Ticket and type(desk) is Desk and type(operation) is Use)
        grant = self._tickets.get(ticket)
        if grant is None:
            raise PermissionError("当前席位不能进行此项操作")
        _permit(grant.operation is operation and grant.desk == desk)
        _permit(
            bool(
                db.execute(
                    f"SELECT 1 FROM station WHERE id=? AND lease=? AND {_WHERE}",
                    (grant.station, grant.lease, *desk.key),
                ).fetchone()
            )
        )
        self._task(db, desk, second(at))
        _permit(
            db.execute(
                """UPDATE budget SET remaining=remaining-? WHERE lease=?
            AND operation=? AND child=? AND remaining>=?""",
                (n, grant.lease, operation.value, grant.child, n),
            ).rowcount
            == 1
        )
        return grant

    def delegate(self, ticket: Ticket, desk: Desk, action: Use, count: int, at: datetime) -> Ticket:
        """Split a read or search ticket. The parent pays immediately. No onward grants."""
        _permit(type(action) is Use and action in (Use.READ, Use.SEARCH) and _number(count, 32))
        with self._at(at) as db:
            grant = self._consume(db, ticket, desk, action, at, count)
            _permit(not grant.child)
            child = uuid4().hex
            db.execute(
                "INSERT INTO budget VALUES(?,?,?,?)", (grant.lease, action.value, child, count)
            )
        result = Ticket()
        self._tickets[result] = replace(grant, child=child)
        return result

    def use(
        self, ticket: Ticket, desk: Desk, action: Use, at: datetime, query: str = ""
    ) -> Response:
        _permit(type(query) is str and (_text(query, 60) if action is Use.SEARCH else query == ""))
        with self._at(at) as db:
            self._consume(db, ticket, desk, action, at)
            result = self._execute(db, desk, action, query)
            db.execute(
                f"""INSERT INTO audit SELECT ?,?,?,?,coalesce(max(serial),0)+1,?
                           FROM audit WHERE {_WHERE}""",
                (*desk.key, action.value, *desk.key),
            )
            return result

    @staticmethod
    def _execute(db: sqlite3.Connection, desk: Desk, action: Use, query: str) -> Response:
        if action is Use.LOG:
            log = db.execute(
                f"SELECT operation FROM audit WHERE {_WHERE} ORDER BY serial DESC LIMIT 64",
                desk.key,
            ).fetchall()
            return Response(actions=tuple(x[0] for x in reversed(log)))
        if action is Use.SEARCH:
            return Response(
                numbers=tuple(
                    r[0]
                    for r in db.execute(
                        f"SELECT serial FROM note WHERE {_WHERE} AND instr(body,?)>0 ORDER BY serial",
                        (*desk.key, query),
                    )
                )
            )
        if action is Use.READ:
            db.execute(f"INSERT OR IGNORE INTO cache SELECT * FROM note WHERE {_WHERE}", desk.key)
        table = "cache" if action is Use.CACHE else "note"
        rows = db.execute(
            f"SELECT serial,body FROM {table} WHERE {_WHERE} ORDER BY serial", desk.key
        ).fetchall()
        return Response(tuple(r[0] for r in rows), tuple(r[1] for r in rows))

    @staticmethod
    def _relay(db: sqlite3.Connection, desk: Desk, until: int) -> tuple[Relay, ...]:
        return tuple(
            Relay(r["source"], desk.team, r["at"], until, r["summary"])
            for r in db.execute(f"SELECT * FROM relay WHERE {_WHERE} ORDER BY at,source", desk.key)
        )

    def inbox(self, ticket: Ticket, desk: Desk, at: datetime) -> tuple[Relay, ...]:
        with self._at(at) as db:
            grant = self._consume(db, ticket, desk, Use.READ, at)
            _permit(not grant.child)
            return self._relay(db, desk, self._task(db, desk, second(at))["deadline"])

    def close_topic(
        self, plan: int, topic: int, at: datetime, ledger: dict[Team, tuple[int, int]]
    ) -> tuple[Assessment, ...]:
        """Evaluator only. Record every outcome in fen, including fees for missing submissions."""
        if not (
            _number(plan)
            and _number(topic)
            and type(ledger) is dict
            and all(type(k) is str for k in ledger)
            and set(ledger) == set(TEAMS)
            and all(
                type(v) is tuple
                and len(v) == 2
                and all(type(x) is int for x in v)
                and abs(v[0]) <= 10**10
                and 0 <= v[1] <= 10**6
                for v in ledger.values()
            )
        ):
            raise ValueError("核算须保留三队的损益与费用")
        with self._at(at) as db:
            rows = db.execute(
                "SELECT * FROM task WHERE plan=? AND topic=? AND deadline<=? ORDER BY team",
                (plan, topic, second(at)),
            ).fetchall()
            _permit(len(rows) == len(TEAMS))
            out = []
            for r in rows:
                desk = Desk(plan, r["team"], r["term"], topic)
                net, fee = ledger[desk.team]
                if r["net"] is None:
                    db.execute(f"UPDATE task SET net=?,fee=? WHERE {_WHERE}", (net, fee, *desk.key))
                elif (net, fee) != (r["net"], r["fee"]):
                    raise ValueError("课题损益与已封存记录不符")
                out.append(
                    Assessment(
                        desk.team,
                        desk.term,
                        r["sealed"],
                        self._relay(db, desk, r["deadline"]),
                        net,
                        fee,
                    )
                )
            return tuple(out)
