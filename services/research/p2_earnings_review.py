"""Fixed two-edition A review and an independent D control. No outbound transport."""

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Self

from packages.contracts.pilot_research import CloudProvider

from .p2_benchmark import stream_question
from .p2_catalog import Scope
from .p2_earnings import (
    CLOSE,
    COMPANY,
    FIELDS,
    PERIODS,
    SOURCE,
    Snapshot,
    State,
    Verdict,
    Version,
    as_of,
    frozen,
)
from .p2_reconcile import Acknowledgement, Permission
from .p2_reservations import Reading, Step, Ticket
from .p2_review_book import Question, ReviewBook
from .p2_routing import Job, Pin, Role
from .p2_team_limits import Account
from .pilot_cloud import Blocked
from .pilot_protocol import MODELS
from .pilot_resources import INSTITUTION_SLOTS
from .pilot_teams import Seat
from .policy import Material

# The two A reviewers work independently. D sees neither their prompts nor their answers.
ROLES: tuple[tuple[CloudProvider, Role], ...] = (
    ("openai", "A"),
    ("deepseek", "A-counter"),
    ("qwen", "D-counter"),
)
KEYS = frozenset({"source", "company", "unit", "edition", "periods", "fields", "values", "refs"})
SAMPLE = Material(KEYS, frozenset({"send", "calculate", "adopt"}))
type Grants = tuple[Permission, Permission, Permission]


def _roster() -> tuple[Step, ...]:
    steps = []
    for v in (1, 2):
        for i, (provider, role) in enumerate(ROLES):
            n = (v - 1) * 3 + i + 1
            job = Job(
                n,
                role,
                Scope(provider, 1, 1, "local", 1, 1),
                (Pin(MODELS[provider], "R1"),),
                300,
                2,
                (SAMPLE,),
                KEYS,
                i != 2,
            )
            steps.append(Step(4, 1, 1, v, v, i + 1, job))
    return tuple(steps)


def _edition(n: int) -> Version:
    if type(n) is not int or not 1 <= n <= 6:
        raise Blocked("只接受两版各三个固定岗位")
    return 1 if n <= 3 else 2


def _granted(n: int, grants: Grants) -> Permission | None:
    return grants[(n - 1) % 3] if type(grants) is tuple and len(grants) == 3 else None


def _label(t: Ticket) -> str:
    return "R" + sha256(t.operation.encode("ascii")).hexdigest()[:24]


def _facts(item: Snapshot) -> dict:
    return dict(
        source=SOURCE,
        company=COMPANY,
        unit="fen",
        edition=item.version,
        periods=[p.isoformat() for p in PERIODS],
        fields=FIELDS,
        refs=item.refs,
        values=item.totals(),
    )


def _fingerprint(data: dict) -> bytes:
    return sha256(json.dumps(data, separators=(",", ":"), sort_keys=True).encode()).digest()


_INSTRUCTIONS = (
    "用 values 返回第三季度收入、经营现金流净额的整数分，用 bound 返回十倍现金流减收入的整数分。",
    "用 values 返回第三季度归母、扣非归母的整数分，用 bound 返回归母减五倍两者之差的整数分。",
    "用 values 返回第三季度四项整数分，沿用 fields 顺序。用 bound 返回两项余量数组，依次为十倍现金流减收入、归母减五倍归母与扣非之差。",
)


def _prompt(t: Ticket) -> bytes:
    snap = frozen(_edition(t.number))
    return stream_question(
        t.scope.provider,
        dict(
            task=_label(t),
            **_facts(snap),
            instruction="虚构资料。两期累计分按报告期及字段顺序展平。后一项同字段累计减前一项。只答 JSON，原样带回 task、edition 和八项 refs。"
            + _INSTRUCTIONS[(t.number - 1) % 3],
        ),
    )


def _answer(t: Ticket) -> dict:
    s = frozen(_edition(t.number))
    q = s.quarter()
    a = 10 * q.cash - q.revenue
    b = q.profit - 5 * q.spread
    data = (
        ([q.revenue, q.cash], a),
        ([q.profit, q.recurring], b),
        ([q.revenue, q.profit, q.recurring, q.cash], [a, b]),
    )
    values, bound = data[(t.number - 1) % 3]
    return dict(task=_label(t), edition=s.version, refs=s.refs, values=values, bound=bound)


@dataclass(frozen=True, slots=True)
class Assessment:
    status: State
    # Audit history can outlive permission to adopt the result.
    signatures: tuple[tuple[int, int], ...]
    experiments: tuple[tuple[int, int], ...]
    sealed: tuple[int | None, ...]
    adopted: Verdict | None
    reproduced: bool
    accounts: tuple[Account, ...]


class _Ledger(ReviewBook):
    _name = "p2-test-earnings.sqlite"
    _app_id = 0x45415231
    _tables = {
        **ReviewBook._tables,
        "signatures": """CREATE TABLE signatures(
            version INTEGER PRIMARY KEY CHECK(version IN(1,2)), origin TEXT NOT NULL,
            signed INTEGER NOT NULL CHECK(signed>=100 AND signed<160), inputs BLOB NOT NULL) STRICT""",
        "experiments": """CREATE TABLE experiments(
            version INTEGER PRIMARY KEY CHECK(version IN (1,2)), registered INTEGER NOT NULL,
            inputs BLOB NOT NULL) STRICT""",
    }
    _expected = staticmethod(_answer)
    _body = staticmethod(_prompt)

    def _allowed(self, db: sqlite3.Connection, n: int, grants: Grants, now: int) -> bool:
        return self._permitted(db, n, _granted(n, grants), now, "adopt")

    def issue(self, n: int, grants: Grants, now: int) -> Question | None:
        version = _edition(n)
        with self._transaction(now) as db:
            s = as_of(now).snapshot
            if (
                not s
                or s.version != version
                or now >= CLOSE
                or db.execute("SELECT 1 FROM calls WHERE number=?", (n,)).fetchone()
                or self._balance(db, now).occupied >= INSTITUTION_SLOTS
            ):
                return None
            p = _granted(n, grants)
            if not self._permitted(db, n, p, now, "send") or p is None:
                return None
            return self._issue(db, n, p.profile, now)

    def seal(self, t: Ticket, grants: Grants, now: int) -> bool:
        with self._transaction(now) as db:
            self.bound(db, t)
            s = as_of(now).snapshot
            if not s or s.version != _edition(t.number) or now >= CLOSE:
                return False
            return self._seal(db, t, _granted(t.number, grants), now)

    def sign(self, version: Version, authorized: bool, grants: Grants, now: int) -> bool:
        with self._transaction(now) as db:
            s = as_of(now).snapshot
            if (
                not authorized
                or type(version) is not int
                or not s
                or s.version != version
                or now >= CLOSE
            ):
                return False
            jobs = (1, 2) if version == 1 else (4, 5)
            if any(t is None or t >= now for t in self._sealed(db, jobs)) or not all(
                self._allowed(db, n, grants, now) for n in jobs
            ):
                return False
            return bool(
                db.execute(
                    "INSERT OR IGNORE INTO signatures VALUES(?,?,?,?)",
                    (version, self._scope, now, _fingerprint(_facts(s))),
                ).rowcount
            )

    def register(self, now: int) -> bool:
        # Reopen B's *sample* from the original evidence, without A's verdict.
        with self._transaction(now) as db:
            s = as_of(now).snapshot
            if not s or now >= CLOSE or db.execute("SELECT stopped FROM roster").fetchone()[0]:
                return False
            return bool(
                db.execute(
                    "INSERT OR IGNORE INTO experiments VALUES(?,?,?)",
                    (s.version, now, _fingerprint(_facts(s))),
                ).rowcount
            )

    def assessment(self, grants: Grants, now: int) -> Assessment:
        with self._transaction(now) as db:
            v = as_of(now)
            s = v.snapshot
            signatures = db.execute(
                "SELECT version,signed,origin,inputs FROM signatures ORDER BY version"
            ).fetchall()
            experiments = db.execute(
                "SELECT version,registered,inputs FROM experiments ORDER BY version"
            ).fetchall()
            for row in (*signatures, *experiments):
                if row["inputs"] != _fingerprint(_facts(frozen(row["version"]))):
                    raise Blocked("历史输入与登记版本不符")
            sealed = self._sealed(db, (1, 2, 3, 4, 5, 6))
            adopted: Verdict | None = None
            reproduced = False
            if s is not None and now >= CLOSE:
                i = 0 if s.version == 1 else 3
                signed = any(
                    row["version"] == s.version and row["origin"] == self._scope
                    for row in signatures
                )
                if (
                    signed
                    and all(t is not None for t in sealed[i : i + 2])
                    and all(self._allowed(db, n, grants, now) for n in (i + 1, i + 2))
                ):
                    adopted = s.quarter().verdict
                reproduced = sealed[i + 2] is not None and self._allowed(db, i + 3, grants, now)
            accounts = tuple(a for a in self._balance(db, now).accounts if a.owner in ("A", "D"))
            return Assessment(
                v.status,
                tuple((r[0], r[1]) for r in signatures),
                tuple((r[0], r[1]) for r in experiments),
                sealed,
                adopted,
                reproduced,
                accounts,
            )


class EarningsReview:
    """An isolated test day, never a writable portfolio or notification channel."""

    def __init__(self, folder: Path, manager: Seat):
        if type(manager) is not Seat or (manager.team, manager.term, manager.provider) != (
            "A",
            "A-1",
            "openai",
        ):
            raise Blocked("只接受虚构的 A-1 席位")
        self._seat = manager
        self._ledger = _Ledger(folder, _roster())

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc) -> None:
        self._ledger.__exit__(*exc)

    def handoff(self, n: int, grants: Grants, now: int) -> Question | None:
        return self._ledger.issue(n, grants, now)

    def receive(self, ticket: Ticket, chunks: Iterable[bytes], now: int) -> Acknowledgement:
        return self._ledger.receive(ticket, chunks, now)

    def meter(self, reading: Reading, now: int) -> Acknowledgement:
        return self._ledger.account(reading, now)

    def seal(self, ticket: Ticket, grants: Grants, now: int) -> bool:
        return self._ledger.seal(ticket, grants, now)

    def sign(self, manager: Seat, version: Version, grants: Grants, now: int) -> bool:
        return self._ledger.sign(version, manager is self._seat, grants, now)

    def open_experiment(self, now: int) -> bool:
        return self._ledger.register(now)

    def assess(self, grants: Grants, now: int) -> Assessment:
        return self._ledger.assessment(grants, now)

    def recover(self, now: int) -> None:
        self._ledger.recover(now)

    def stop(self, now: int, provider: CloudProvider | None = None) -> None:
        self._ledger.stop(now, provider)

    def restore(self, folder: Path) -> None:
        self._ledger.restore(folder)
