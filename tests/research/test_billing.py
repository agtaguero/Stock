"""All money here is synthetic and denominated in integer fen."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Barrier

import pytest

from services.foundation.storage import Conflict, Store
from services.research import billing

NOW = "2026-12-29T11:32:00.000+08:00"
VALID = "2026-12-29T12:32:00.000+08:00"


def reserve(db, key, cost, *, cap=15000, expires=VALID, paid=True):
    billing.reserve(db, key, "A-1", 1, NOW, cap=cap, maximum=cost, valid_until=expires, paid=paid)


def test_two_workers_contend_for_last_three_yuan(tmp_path):
    with closing(Store(tmp_path, [])) as store:
        with store.transaction() as db:
            reserve(db, "known", 14000)
            billing.mark_sent(db, "known", NOW)
            billing.settle(db, "known", 14000, NOW)
            reserve(db, "unknown", 300)
            billing.mark_sent(db, "unknown", NOW)
            billing.interrupt(db, 1, NOW)
            reserve(db, "in-flight", 400)
            billing.mark_sent(db, "in-flight", NOW)
            assert billing.balance(db, "2026-12", 15000).remainingFen == 300
        ready = Barrier(2)

        def claim(key):
            ready.wait(timeout=3)
            try:
                with store.transaction() as db:
                    reserve(db, key, 200)
                return key
            except Conflict:
                return None

        with ThreadPoolExecutor(max_workers=2) as executor:
            winners = [key for key in executor.map(claim, ["one", "two"]) if key]
        assert len(winners) == 1
        key = winners[0]
        with store.transaction() as db:
            reserve(db, key, 200)
            assert billing.balance(db, "2026-12", 15000).remainingFen == 100
            with pytest.raises(Conflict):
                reserve(db, key, 201)
            billing.mark_sent(db, key, NOW)
            with pytest.raises(Conflict):
                billing.mark_sent(db, key, NOW)
            assert billing.settle(db, key, 120, NOW)
            assert not billing.settle(db, key, 120, NOW)
            with pytest.raises(Conflict):
                billing.settle(db, key, 125, NOW)
    with closing(Store(tmp_path, [])) as other, other.engine.connect() as db:
        limits = billing.balance(db, "2026-12", 15000)
        assert (limits.remainingFen, limits.sentFen, limits.unknownFen, limits.settledFen) == (
            180,
            400,
            300,
            14120,
        )
        assert billing.balance(db, "2027-01", 15000).remainingFen == 14300


@pytest.mark.parametrize(
    ("maximum", "params"),
    [
        (0, {"cap": 0}),
        (100, {"cap": 0}),
        (None, {}),
        (1, {"paid": False}),
        (200, {"expires": NOW}),
        (500, {"expires": None}),
        (-1, {}),
        (True, {}),
    ],
)
def test_no_overrides_for_missing_terms_or_amounts(tmp_path, maximum, params):
    with closing(Store(tmp_path, [])) as store, store.transaction() as db:
        with pytest.raises(Conflict):
            reserve(db, "blocked", maximum, **params)
        assert not billing.charges(db, 1)


def test_real_overage_is_recorded_and_freezes_new_paid_reservations(tmp_path):
    with closing(Store(tmp_path, [])) as store, store.transaction() as db:
        reserve(db, "extra", 200)
        billing.mark_sent(db, "extra", NOW)
        billing.settle(db, "extra", 255, NOW)
        balance = billing.balance(db, "2026-12", 15000)
        assert balance.excessFen == 55 and balance.frozen and balance.settledFen == 255
        with pytest.raises(Conflict):
            reserve(db, "no", 1)
        reserve(db, "local", 0, paid=False, cap=0)
        billing.interrupt(db, 1, NOW)
        with pytest.raises(Conflict):
            billing.settle(db, "local", 0, NOW)
