from apps.server.realtime import LAST, snapshot
from services.market import demo
from services.market.instruments import CLOSE, OPEN, STARTS, hhmmss, replay_second
from tests.performance.demo_revision import rebuild


def test_revisions_match_full_snapshots_across_disclosure_fill_and_candle_boundaries():
    seconds = {t for t in STARTS[::15]} | {OPEN, CLOSE, OPEN + LAST}
    for times in demo.replay_marks().values():
        seconds.update(replay_second(t) for t in times)
    # Reverse time and cross every event both ways. Include the late print,
    # the break, the closing auction and the previous day's corrections.
    for center in sorted(seconds, reverse=True):
        for offset in (1, -1, 0, 2):
            if OPEN <= center + offset <= OPEN + LAST:
                at = hhmmss(center + offset)
                assert snapshot(at).model_dump_json() == rebuild(at).model_dump_json()


def test_snapshot_wire_payload_cannot_change_a_later_revision():
    view = snapshot("14:09:00").model_dump()
    view["portfolio"]["cashFen"] = 0
    view["quotes"][0]["spark"].clear()
    view["discoveries"][0]["event"]["title"] = "wrong"
    assert snapshot("14:09:01").model_dump_json() == rebuild("14:09:01").model_dump_json()
