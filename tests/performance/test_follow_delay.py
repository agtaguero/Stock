import pytest

from services.following.delay import schedule
from tests.performance.follow_delay import Observation, Quote, compare, example


def test_example_uses_first_receipt_and_keeps_every_scenario():
    assert example() == [
        Observation("B 队", 0, "候选报价", Quote(1, 1, 2040)),
        Observation("+1 分钟", 70, "候选报价", Quote(75, 75, 2045)),
        Observation("+5 分钟", 310, "候选报价", Quote(311, 311, 2036)),
        Observation("+15 分钟", 910, "候选报价", Quote(911, 911, 2048)),
        Observation("+30 分钟", 1810, "计划已失效"),
    ]


@pytest.mark.parametrize(("phone", "email"), [(None, 2), (3, 2), (2, None), (2, 2)])
def test_delivery_order_and_late_quotes(phone, email):
    rows = compare(
        (
            Quote(62, 63, 90),  # Same second as readiness, ordering unknown.
            Quote(63, 80, 91),
            Quote(64, 64, 99, tradable=False),
            Quote(65, 65, 101),
            Quote(66, 67, 100),
        ),
        limit_fen=100,
        stop_s=100,
        phone_received_s=phone,
        email_received_s=email,
    )
    assert rows[1] == Observation("+1 分钟", 62, "候选报价", Quote(66, 67, 100))


def test_unconfirmed_delivery_does_not_reuse_team_price():
    rows = compare(
        (Quote(1, 1, 100), Quote(90, 90, 99)),
        limit_fen=100,
        stop_s=120,
        phone_received_s=None,
        email_received_s=None,
    )
    assert rows[0].quote == Quote(1, 1, 100)
    assert all(r.status == "送达未证实" and r.quote is None for r in rows[1:])


def test_stop_excludes_delayed_publication_and_new_events():
    rows = compare(
        (Quote(0, 0, 100), Quote(66, 300, 100), Quote(300, 300, 99)),
        limit_fen=100,
        stop_s=300,
        phone_received_s=0,
        email_received_s=350,
    )
    assert [r.status for r in rows] == ["无合格报价"] * 2 + ["计划已失效"] * 3
    assert all(r.quote is None for r in rows)


@pytest.mark.parametrize("bad", [Quote(6, 5, 100), Quote(1, 1, 0)])
def test_invalid_evidence_stops_comparison(bad):
    with pytest.raises(ValueError, match="Invalid quote"):
        compare((bad,), limit_fen=100, stop_s=90, phone_received_s=0, email_received_s=None)


@pytest.mark.parametrize(("limit", "stop", "receipt"), [(0, 120, 0), (100, 0, 0), (100, 120, -1)])
def test_invalid_order_or_receipt(limit, stop, receipt):
    with pytest.raises(ValueError, match="Invalid order"):
        compare((), limit_fen=limit, stop_s=stop, phone_received_s=receipt, email_received_s=None)


@pytest.mark.parametrize("receipt", [False, True, -1, 10.0, "10"])
def test_bad_secondary_receipt_must_not_silently_change_the_timeline(receipt):
    with pytest.raises(ValueError, match="Invalid order"):
        schedule(phone_received_s=0, email_received_s=receipt)


def test_each_side_has_its_own_schedule_even_if_receipts_are_missing_or_delayed():
    buy = schedule(phone_received_s=10, email_received_s=40)
    sell = schedule(phone_received_s=None, email_received_s=40)
    lost = schedule(phone_received_s=None, email_received_s=None)
    assert [s.minutes for s in buy] == [0, 1, 5, 15, 30]
    assert [s.start_s for s in buy] == [0, 70, 310, 910, 1810]
    assert [s.start_s for s in sell] == [0, 100, 340, 940, 1840]
    assert [s.start_s for s in lost] == [0, None, None, None, None]
