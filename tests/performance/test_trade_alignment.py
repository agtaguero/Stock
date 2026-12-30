"""Only invented submissions. No real market information or network access."""

import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from pydantic import ValidationError

from services.market.instruments import SHANGHAI

from . import trade_demo as example
from .overlap_report import write_view
from .source_comparison import Comparison, compare, main
from .trade_alignment import REASONS, Trade, TradeCheck, bucket, classify

PAIR = ("DEMO_A", "DEMO_B")
WHEN = datetime(2026, 12, 21, 10, 5, 30, tzinfo=SHANGHAI)
T = Trade(
    symbol="EXAMPLE.A",
    price=1000,
    tick=1,
    unit="fen",
    adjustment="raw",
    precision="millisecond",
    origin="exchange",
    series="EX.SEGMENT",
    sequence=0,
)


def edited(**updates):
    return Trade.model_validate(T.model_dump() | updates)


def test_ticks_group_exact_boundaries():
    with pytest.raises(ValueError):
        bucket(0)
    assert [bucket(n) for n in (1, 2, 4, 5, 9, 10, 999)] == [
        "one",
        "two_to_four",
        "two_to_four",
        "five_to_nine",
        "five_to_nine",
        "ten_plus",
        "ten_plus",
    ]


@pytest.mark.parametrize(
    ("reason", "other"),
    [
        ("missing_terms", None),
        ("price_basis", edited(adjustment="adjusted")),
        ("price_basis", edited(adjustment="unknown")),
        ("price_basis", edited(unit="other")),
        ("price_basis", edited(tick=2)),
        ("price_basis", edited(tick=0)),
        ("off_tick", edited(price=0)),
        ("off_tick", edited(price=-1)),
        ("precision", edited(precision="second")),
        ("precision", edited(precision="unknown")),
        ("no_common_id", edited(origin="provider")),
        ("no_common_id", edited(origin="unknown")),
        ("no_common_id", edited(sequence=None)),
        ("no_common_id", edited(series=None)),
        ("no_common_id", edited(series="Unverified")),
        ("no_common_id", edited(series="Unknown")),
        ("different_id", edited(series="EX.segment")),
        ("different_id", edited(sequence=1)),
        ("conflict", edited(price=1010)),
        ("equal", T),
    ],
)
def test_only_the_same_exchange_event_is_compared(reason, other):
    assert classify(WHEN, WHEN, WHEN, T, other) == reason
    assert classify(WHEN, WHEN, WHEN, other, T) == reason


def test_timing_grid_and_price_grid_are_independent():
    earlier = WHEN - timedelta(milliseconds=1)
    assert classify(WHEN, WHEN, earlier, T, T) == "different_time"
    assert classify(WHEN, WHEN, earlier, T, edited(price=1010)) == "different_time"
    second = edited(precision="second")
    assert classify(WHEN, earlier, earlier, second, second) == "precision"
    assert classify(WHEN, WHEN, WHEN, second, second) == "equal"
    assert classify(WHEN, WHEN, WHEN, edited(tick=2), edited(tick=2, price=1001)) == "off_tick"
    assert classify(WHEN, WHEN, WHEN, edited(tick=0), edited(tick=0)) == "price_basis"
    lunch = WHEN.replace(hour=12)
    for times in [(lunch, WHEN, WHEN), (WHEN, lunch, WHEN), (WHEN, WHEN, lunch)]:
        assert classify(*times, T, T) == "off_session"
    with pytest.raises(ValueError):
        classify(WHEN, WHEN, WHEN, T, edited(symbol="EXAMPLE.B"))


@pytest.mark.parametrize(
    "fields",
    [
        {"sequence": True},
        {"sequence": -1},
        {"price": "1000"},
        {"price": True},
        {"price": 10.0},
        {"series": "unexpected\nrow"},
        {"account": "unused"},
    ],
)
def test_reject_invalid_identifiers_or_numeric_types(fields):
    with pytest.raises(ValidationError):
        edited(**fields)


def test_reject_ambiguous_details():
    sample = next(
        example.checks(next(example.configuration().plans(example.configuration().sources[0])))
    )
    fields = sample.model_dump()
    for extra in [T, sample.trades[0]]:
        with pytest.raises(ValidationError):
            TradeCheck.model_validate(fields | {"trades": [*fields["trades"], extra.model_dump()]})


def test_identical_coverage_does_not_establish_identical_comparability(tmp_path):
    result = example.exercise()
    paired = result["overlap"]
    assert result["approved"] is False and result["trading_days_credited"] == 0
    assert result["shared_declared_upstreams"] == {"demo_shared": list(PAIR)}
    assert paired["expected"] == 1000
    assert paired["both"] == 980 and paired["left_only"] == paired["right_only"] == 10
    assert paired["trades"] == dict(
        compared=500,
        equal=490,
        equal_pct_of_expected=49,
        conflict=10,
        absolute_ticks=dict(one=5, two_to_four=0, five_to_nine=0, ten_plus=5),
        incomparable=480,
        reasons={k: 410 if k == "no_common_id" else 10 for k in REASONS},
        comparable_pct=51.02041,
        conflict_pct=2,
    )
    assert len(paired["slices"]) == 10
    for i, entry in enumerate(paired["slices"]):
        decisions = entry["trades"]
        assert decisions["compared"] == (10 if i % 2 else 90)
        assert decisions["conflict_pct"] == (10 if i % 2 else 1.11111)
        assert decisions["compared"] + sum(decisions["reasons"].values()) == entry["both"] == 98
    generated = tmp_path / "summary.html"
    write_view(result, generated)
    recorded = Path(__file__).resolve().parents[2] / "docs/evidence/p17/trades.html"
    assert generated.read_bytes() == recorded.read_bytes()
    html = generated.read_text()
    for field in (
        "DEMO01",
        "DEMO_MATCH",
        "fictional.trades.v1",
        str(tmp_path),
        '"sequence"',
        '"price":1000',
    ):
        assert field not in html
    assert "connect-src 'none'" in html


def test_eligible_first_then_strict_terms_even_with_missing_round_and_entire_file(tmp_path):
    original = example.configuration()
    raw = original.model_dump(mode="json")
    raw["days"][0]["independent_halts"] = ["DEMO01"]
    manifest = Comparison.model_validate_json(json.dumps(raw))
    example.write(manifest, tmp_path)
    a, b = list(manifest.plans(manifest.sources[0]))[:2]
    # A synthetic harness deliberately lacks one period.
    (tmp_path / (b.fingerprint() + ".jsonl")).rename(tmp_path / "omitted")
    path = tmp_path / (a.fingerprint() + ".jsonl")
    lines = [json.loads(x) for x in path.read_text().splitlines()]
    lines.pop(6)
    for line in lines[1:]:
        line.pop("trades")
        for reading in line["readings"]:
            if reading["symbol"] == "DEMO02":
                reading["source"] = (a.at(line["index"]) - timedelta(milliseconds=5001)).isoformat()
            if reading["symbol"] == "DEMO03":
                reading["available"] = (a.at(line["index"]) + timedelta(milliseconds=1)).isoformat()
    path.write_text("".join(json.dumps(row) + "\n" for row in lines))
    with pytest.raises(ValueError):
        compare(manifest, tmp_path, pair=PAIR)
    result = compare(manifest, tmp_path, pair=PAIR, trades=True, gaps=True)
    paired = result["overlap"]
    morning, pm = paired["slices"][:2]
    assert morning["expected"] == 80 and morning["both"] == 36
    assert morning["trades"]["reasons"]["missing_terms"] == 36
    assert morning["trades"]["comparable_pct"] == 0 and morning["trades"]["conflict_pct"] is None
    assert pm["both"] == 0 and pm["trades"]["comparable_pct"] is None
    assert pm["right_only"] == 79 and pm["neither"] == 1
    assert sum(pm["trades"]["reasons"].values()) == 0
    assert all("gaps" in row for row in paired["slices"])
    assert result["products"][0]["slices"][0]["failures"] == dict(
        stale=19, bad_clock=19, missed_round=4, timeout=1
    )
    swapped = compare(manifest, tmp_path, pair=PAIR[::-1], trades=True)["overlap"]
    assert swapped["trades"] == paired["trades"] and swapped["left_only"] == paired["right_only"]
    assert [s["trades"] for s in swapped["slices"]] == [s["trades"] for s in paired["slices"]]


def test_explicit_cli_does_not_infer_prices_from_coverage(tmp_path, monkeypatch, capsys):
    config = example.configuration()
    with pytest.raises(ValueError):
        compare(config, tmp_path, trades=True)
    with pytest.raises(ValueError):
        compare(example.scenario(full=False), tmp_path, pair=PAIR, trades=True)
    with pytest.raises(ValueError):
        compare(config.model_copy(update={"purpose": "watch"}), tmp_path, pair=PAIR, trades=True)
    manifest = tmp_path / "plan.json"
    manifest.write_text(config.model_dump_json())
    args = ["compare", str(manifest), "--observations", str(tmp_path), "--trades"]
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(SystemExit):
        main()
    capsys.readouterr()
    monkeypatch.setattr(
        sys, "argv", [*args, "--pair", *PAIR, "--html", str(tmp_path / "empty.html")]
    )
    main()
    counts = json.loads(capsys.readouterr().out)["overlap"]
    assert counts["neither"] == 1000 and counts["trades"]["compared"] == 0
    assert counts["trades"]["conflict_pct"] is None
    assert counts["trades"]["equal_pct_of_expected"] == 0
    assert "trades" not in compare(config, tmp_path, pair=PAIR)["overlap"]
