"""P2 case 2.3. Frozen tie handling on a fictional pool, before any coding.

The reproducible label ranges are for regression tests, not anonymisation of
real data. No code here can ingest a user portfolio or select live securities.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import lru_cache

from services.market.instruments import SHANGHAI
from services.market.sample_selection import BlindScore, ScoreRevision, Selection, select_as_of

FIRST = datetime(2026, 2, 26, 15, 19, 59, tzinfo=SHANGHAI)
POOL = 250
LIMIT = 40
TRIALS = 32
IDS = tuple(f"TEST{i:03d}" for i in range(1, POOL + 1))


def _check(value: int, end: int) -> None:
    if type(value) is not int or not 0 <= value < end:
        raise ValueError("未登记的时点、行序或编号批次")


def _sample() -> tuple[ScoreRevision, ...]:
    opening = FIRST.replace(minute=0, second=0)
    rows = [
        ScoreRevision(
            k,
            1,
            100 if i < 50 else 99,
            opening,
            opening + timedelta(seconds=2),
            opening + timedelta(seconds=5),
        )
        for i, k in enumerate(IDS)
    ]
    boundary = FIRST + timedelta(seconds=1)
    for i, score in ((1, None), (7, 98), (240, 101)):
        rows.append(
            ScoreRevision(
                IDS[i - 1],
                2,
                score,
                boundary - timedelta(seconds=6),
                boundary - timedelta(seconds=5),
                boundary,
            )
        )
    rows.append(rows[0])
    for i, revision, score in ((1, 3, 102), (240, 3, 100), (250, 2, 101)):
        rows.append(
            ScoreRevision(
                IDS[i - 1], revision, score, FIRST, boundary, boundary + timedelta(seconds=1)
            )
        )
    return tuple(rows)


ROWS = _sample()


def _positions(n: int, seed: int) -> list[int]:
    order = list(range(n))
    for tail in range(n - 1, 0, -1):
        seed = (48271 * seed) % 2147483647
        j = seed % (tail + 1)
        order[tail], order[j] = order[j], order[tail]
    return order


@dataclass(frozen=True, slots=True)
class Change:
    replaced: int
    reordered: bool

    @classmethod
    def between(cls, correct: tuple[str, ...], other: tuple[str, ...]) -> "Change":
        n = len(set(correct).difference(other))
        return cls(n, not n and other != correct)


@dataclass(frozen=True, slots=True)
class Frozen:
    local: Selection
    file_order: tuple[str, ...]

    @property
    def names(self) -> tuple[str, ...]:
        return tuple(r.identity for r in self.local.selected)


@dataclass(frozen=True, slots=True)
class Exercise:
    # The only content available to the synthetic reviewer.
    masked: tuple[BlindScore, ...]
    # Two counterexamples. Never pass either list to a provider.
    file: Change
    aliases: Change


def file_rows(trial: int) -> tuple[ScoreRevision, ...]:
    _check(trial, TRIALS)
    return tuple(ROWS[i] for i in _positions(len(ROWS), 11 + trial))


@lru_cache(maxsize=3 * TRIALS, typed=True)
def freeze(stop: int, trial: int) -> Frozen:
    _check(stop, 3)
    rows = file_rows(trial)
    view = select_as_of(rows, as_of=FIRST + timedelta(seconds=stop), limit=LIMIT)
    # Incorrect control 1 only. Keep the first physical copy of the winning revision.
    pos = {r: i for i, r in reversed(list(enumerate(rows)))}
    by_file = sorted(view.ranking, key=lambda r: (-(r.score or 0), pos[r]))
    return Frozen(view, tuple(r.identity for r in by_file[:LIMIT]))


@lru_cache(maxsize=9 * TRIALS, typed=True)
def exercise(stop: int, channel: int, trial: int) -> Exercise:
    _check(channel, 3)
    batch = freeze(stop, trial)
    base = 10000 + (stop * 3 + channel) * 8000 + trial * POOL
    labels = {key: f"N{base + i:05d}" for key, i in zip(IDS, _positions(POOL, base), strict=True)}
    # Local ranking is not a permitted outbound field. Remove its order too.
    selected = batch.local.blind({k: labels[k] for k in batch.names})
    masked = tuple(sorted(selected, key=lambda r: r.label))
    # Incorrect control 2 only. This is the only use of labels of non-members.
    by_label = sorted(batch.local.ranking, key=lambda r: (-(r.score or 0), labels[r.identity]))
    wrong = tuple(r.identity for r in by_label[:LIMIT])
    return Exercise(
        masked, Change.between(batch.names, batch.file_order), Change.between(batch.names, wrong)
    )
