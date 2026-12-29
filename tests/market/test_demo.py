"""The UI walk-through is tested from the same public queries the server uses."""

from datetime import date

import pytest

from services.market import demo


def test_comparison_is_derived_only_from_available_prior_sessions():
    day = demo.detail("DEMO01", "17:00:00", "day")
    prior = day["bars"][:-1]
    expected = {
        "close5": prior[-5]["close"],
        "close20": prior[-20]["close"],
        "averageVolume5": sum(row["volume"] for row in prior[-5:]) / 5,
    }
    for incremental in (True, False):
        for at in ("09:30:00", "10:33:01", "17:20:00"):
            assert demo.detail("DEMO01", at, incremental=incremental)["comparison"] == expected
            assert demo.detail("DEMO02", at, incremental=incremental)["comparison"] is None
    day["comparison"]["close20"] = 0
    assert demo.detail("DEMO01", "09:30:00")["comparison"] == expected


def test_replay_cutoffs_in_reverse_order():
    for at, volume, complete, title in [
        ("10:33:05", 564200, True, "派给 A、B"),
        ("10:33:01", 564200, True, "提醒送到总监"),
        ("10:33:00", 564200, True, "一分钟成交放大到平时的 8 倍"),
        ("10:32:59", 559800, False, "公告：签下 3.2 亿元订单"),
    ]:
        state = demo.detail("DEMO01", at)
        point = state["bars"][62]
        assert point["time"] == "2026-12-29 10:32:00"
        assert (point["volume"], point["complete"]) == (volume, complete)
        assert state["events"][-1]["title"] == title
        assert all(row["time"] <= "2026-12-29 " + at for row in state["events"])
        assert all(row["time"] <= at for row in state["trades"])
        assert "策略" not in state["reason"]
        if not complete:
            assert "5,642" not in str(state)
            assert "5,598" in str(state["evidence"])
    replay = demo.detail("DEMO01", "10:33:01")
    assert (replay["quote"]["price"], replay["high"], replay["low"]) == (35.37, 35.37, 34.72)
    assert (round(replay["amount"] / 1e8, 2), replay["turnover"], replay["average"]) == (
        2.64,
        0.71,
        35.05,
    )


def test_market_reference_and_book():
    at = "14:32:08"
    current = demo.detail("DEMO01", at)
    assert [q["price"] for q in demo.quotes(at)] == [
        35.58,
        23.63,
        31.27,
        42.85,
        7.87,
        12.48,
        66.30,
        15.02,
        48.66,
        56.41,
        28.39,
        19.49,
        18.15,
    ]
    assert [q["price"] for q in demo.indices(at)] == [3948.16, 13286.4, 3102.75]
    assert (current["open"], current["high"], current["low"]) == (34.92, 35.82, 34.72)
    assert (current["turnover"], current["average"], round(current["amount"] / 1e8, 2)) == (
        2.11,
        35.40,
        7.87,
    )
    assert current["bids"][0] == dict(price=35.58, volume=86300)
    assert current["asks"][0] == dict(price=35.59, volume=117200)
    assert [trade["volume"] for trade in current["trades"][:3]] == [35200, 4200, 5600]


def test_stock_specific_evidence_and_missing_daily_history():
    at = "17:20:00"
    song = demo.detail("DEMO02", at, "day")
    assert song["bars"] == [] and song["quote"]["price"] == 23.54
    assert demo.detail("DEMO02", at)["bars"]
    assert "12 月 23 日" in str(song["evidence"])
    bai = demo.detail("DEMO03", at)
    assert bai["quote"]["price"] == 31.24
    assert "1,400" in str(bai["evidence"]) and "31.20" in str(bai["evidence"])
    assert bai["reason"].count("700") == 2
    assert "700" not in str(demo.detail("DEMO03", "14:08:59")["events"])
    bei = demo.detail("DEMO04", at)
    assert all(e["kind"] == "announcement" for e in bei["events"])
    assert "暂无" in bei["reason"]


@pytest.mark.parametrize(
    "at", ["09:30:00", "10:32:59", "11:30:00", "12:45:51", "14:32:08", "17:20:00"]
)
def test_list_intraday_and_daily_agree(at):
    for quote in demo.quotes(at):
        state = demo.detail(quote["symbol"], at)
        assert state["quote"] == quote
        assert quote["price"] == quote["spark"][-1] == state["bars"][-1]["close"]
        assert quote["time"] == state["trades"][0]["time"] <= at
        assert sum(b["volume"] for b in state["bars"]) == state["volume"]
        assert state["average"] == round(state["amount"] / state["volume"], 2)
        daily = demo.detail(quote["symbol"], at, "day")["bars"]
        if daily:
            assert daily[-2]["close"] == quote["prevClose"]
            assert daily[-1]["complete"] == (at >= "15:00:00")
            for field in ("open", "high", "low", "volume"):
                assert daily[-1][field] == state[field]


def test_calendar_periods_aggregate_only_visible_days():
    at = "10:32:59"

    def bars(period):
        return demo.detail("DEMO01", at, period)["bars"]

    intraday = bars("1d")
    five = bars("5d")
    assert len(five) == 4 * 238 + len(intraday)
    assert five[-len(intraday) :] == intraday
    day = bars("day")
    for period in ("week", "month"):
        last = bars(period)[-1]
        subset = [b for b in day if b["time"] >= last["time"]]
        assert last["complete"] is False
        assert last["open"] == subset[0]["open"]
        assert last["high"] == max(b["high"] for b in subset)
        assert last["low"] == min(b["low"] for b in subset)
        assert last["close"] == subset[-1]["close"]
        assert last["volume"] == sum(b["volume"] for b in subset)
        assert date.fromisoformat(last["time"][:10]).weekday() < 5


def test_break_and_after_close_do_not_manufacture_ticks():
    def read(at):
        return demo.detail("DEMO01", at)

    assert read("11:30:00") == read("12:59:59")
    assert read("15:00:00")["bars"] == read("17:20:00")["bars"]
    assert len(read("15:00:00")["bars"]) == 238
    assert read("14:59:59")["bars"][-1]["time"].endswith("14:56:00")
    assert read("15:00:00")["bars"][-1]["time"].endswith("14:57:00")
    assert read("17:20:00")["quote"]["time"] == "15:00:00"
    assert "0.8" in read("17:20:00")["reason"]


def test_team_decision_never_appears_before_director_event():
    before = demo.detail("DEMO01", "16:19:59")
    after = demo.detail("DEMO01", "16:20:00")
    assert "尚待总监决定" in str(before["evidence"])
    assert "有效目标" not in str(before)
    assert "有效目标为 0" in str(after["evidence"])


def test_query_validation_and_isolation():
    with pytest.raises(KeyError):
        demo.detail("000001", "14:00:00")
    for at in ("09:29:59", "17:20:01", "14:30", "09:30:00+08:00"):
        with pytest.raises(ValueError):
            demo.quotes(at)
    with pytest.raises(ValueError):
        demo.detail("DEMO01", "10:00:00", "other")
    item = demo.detail("DEMO01", "10:00:00")
    item["events"].clear()
    item["bars"][-1]["close"] = 0
    fresh = demo.detail("DEMO01", "10:00:00")
    assert fresh["events"] and fresh["bars"][-1]["close"] > 0


def test_limit_price_uses_visible_trades_and_never_creates_a_seller():
    symbol = "DEMO13"
    touch = demo.detail(symbol, "11:20:08")
    assert touch["quote"]["price"] == touch["limitUp"] == touch["high"] == 20.24
    assert touch["asks"] == [] and touch["bids"][0]["price"] == 20.24
    assert all(row["price"] <= 20.24 for row in touch["trades"])
    earlier = demo.detail(symbol, "10:33:05")
    assert earlier["high"] < 19 and len(earlier["asks"]) == 5
    closed = demo.detail(symbol, "17:20:00", "day")
    assert closed["high"] == closed["bars"][-1]["high"] == 20.24
    assert closed["quote"]["price"] == 18.06
    assert all(18.06 < level["price"] <= 20.24 for level in closed["asks"])


def test_search_records_only_become_visible_with_matching_detail_events():
    last = None
    seen = []
    checkpoints = sorted({t for marks in demo.replay_marks().values() for t in marks})
    for tick in ["09:30:00", *checkpoints, "17:20:00"]:
        seen += demo.discoveries(tick, last)
        assert seen == demo.discoveries(tick)
        for stock in demo.STOCKS:
            rows = [entry["event"] for entry in seen if entry["symbol"] == stock.symbol]
            assert rows == demo.detail(stock.symbol, tick)["events"]
        last = tick
    assert len({r["event"]["eventId"] for r in seen}) == len(seen)
    assert "放量延续 v3.2" not in str(demo.discoveries("15:19:59"))
    assert "放量延续 v3.2" in str(demo.discoveries("15:20:00"))
    assert "三季报更正" not in str(demo.discoveries("11:12:07"))
    assert "三季报更正" in str(demo.discoveries("11:12:08"))
    demo.discoveries("17:20:00")[0]["event"]["title"] = "invalid"
    assert "invalid" not in str(demo.discoveries("17:20:00"))


@pytest.mark.parametrize("incremental", [True, False])
def test_costs_and_mandate_are_tied_to_different_visible_events(incremental):
    def read(at, symbol="DEMO01"):
        return demo.detail(symbol, at, incremental=incremental)

    assert read("15:19:59")["trial"] is None
    report = read("15:20:00")
    result = report["trial"]
    assert result["eventId"] == report["events"][-1]["eventId"]
    assert (
        result["grossBp"] - result["slippageBp"] - result["commissionBp"] - result["stampBp"]
        == result["netBp"]
        == 420
    )
    assert result["benchmarkBp"] - result["netBp"] == 80
    assert result["unseen"] + result["seen"] + result["quarantined"] == result["heldOut"] == 86
    assert read("16:19:59")["orderTrace"] is None
    decision = read("16:20:00")
    target = decision["orderTrace"]
    assert target["eventId"] == decision["events"][-1]["eventId"] != result["eventId"]
    assert target["intentBp"] * target["allocationBp"] // 10000 == target["proposedBp"] == 150
    assert target["effectiveBp"] == 0
    assert read("14:07:59", "DEMO03")["orderTrace"] is None
    for at, qty in [("14:08:00", 0), ("14:08:59", 0), ("14:09:00", 700)]:
        order = read(at, "DEMO03")
        trace = order["orderTrace"]
        assert trace == dict(
            kind="order",
            eventId=order["events"][-1]["eventId"],
            limitFen=3120,
            requested=1400,
            filled=qty,
        )
        assert order["trial"] is None
