"""Fictional observations only. No service, credential or vendor adapter is required."""

import json
from pathlib import Path

import pytest

from .market_sampling import Check, Header, Plan, Reading
from .source_comparison import Comparison, compare, prepare


@pytest.fixture
def config():
    return json.loads((Path(__file__).parent / "fixtures/comparison.json").read_text("utf-8"))


def manifest(config) -> Comparison:
    return Comparison.model_validate_json(json.dumps(config))


def record(plan: Plan, folder: Path, *, omit: int | None = None) -> Path:
    file = folder / (plan.fingerprint() + ".jsonl")
    with file.open("x", encoding="utf-8") as f:
        print(Header(plan_sha256=plan.fingerprint()).model_dump_json(), file=f)
        for i in range(plan.checks):
            if i == omit:
                continue
            t = plan.at(i)
            rows = [
                Reading(symbol=code, status="ok", source=t, received=t, available=t)
                for code in plan.roster
                if code not in plan.independent_halts
            ]
            print(Check(index=i, at=t, readings=rows).model_dump_json(), file=f)
    return file


def test_templates_alone_are_not_observations(tmp_path, config):
    c = manifest(config)
    root = tmp_path / "fresh"
    assert prepare(c, root) == 20
    assert not list(root.glob("*.jsonl"))
    sample = next(root.glob("*.plan.json"))
    p = Plan.model_validate_json(sample.read_bytes())
    key = p.fingerprint()
    assert sample.name == f"{key}.plan.json"
    assert Header.model_validate_json((root / f"{key}.header").read_bytes()).plan_sha256 == key
    before = sample.read_bytes()
    with pytest.raises(FileExistsError):
        prepare(c, root)
    assert sample.read_bytes() == before
    result = compare(c, root)
    assert result["basis"] == "quote"
    assert result["scheduled_dates"] == [d["day"] for d in config["days"]]
    assert result["shared_declared_upstreams"] == {"shared": ["DEMO_A", "DEMO_B"]}
    a, b, pending, unopened = result["products"]
    for source in (a, b):
        assert source["observed_dates"] == []
        assert source["missing_checks"] == 25 and source["missing_files"] == 10
        assert source["expected"] == 50 and source["coverage_pct"] == 0
        assert source["all_slices_met"] is False
    assert pending["availability"] == "unconfirmed"
    assert unopened["availability"] == "unopened"
    for source in (pending, unopened):
        assert source["all_slices_met"] is None
        assert source["slices"] == [] and "coverage_pct" not in source


def test_missing_open_is_visible_despite_high_total(tmp_path, config):
    config["windows"][0]["checks"] = 1
    config["windows"][1]["checks"] = 99
    c = manifest(config)
    plans = list(c.plans(c.sources[0]))
    for plan in plans[1:]:
        record(plan, tmp_path)
    a, b, *_ = compare(c, tmp_path)["products"]
    assert len(a["observed_dates"]) == 5
    assert (a["qualified"], a["expected"], a["coverage_pct"]) == (998, 1000, 99.8)
    assert a["missing_files"] == a["missing_checks"] == 1
    assert a["slices"][0]["failures"] == {"missed_round": 2}
    assert a["worst_coverage"] == {"day": "2026-12-21", "phase": "opening", "coverage_pct": 0}
    assert a["all_slices_met"] is False
    assert b["missing_checks"] == 500 and b["missing_files"] == 10


def test_partial_checks_are_not_dropped_and_perfect_does_not_approve(tmp_path, config):
    c = manifest(config)
    for source in c.sources[:2]:
        for i, plan in enumerate(c.plans(source)):
            record(plan, tmp_path, omit=1 if i == 3 and source == c.sources[1] else None)
    result = compare(c, tmp_path)
    a, b, *_ = result["products"]
    assert a["coverage_pct"] == 100 and a["all_slices_met"] is True
    assert b["missing_files"] == 0 and b["missing_checks"] == 1
    assert b["qualified"] == 48 and b["worst_coverage"]["phase"] == "midday"
    assert b["all_slices_met"] is False
    for item in [result, *result["products"], *a["slices"], *b["slices"]]:
        assert item["approved"] is False and item["trading_days_credited"] == 0


def test_no_eligible_prices_is_unscored(tmp_path, config):
    for day in config["days"]:
        day["independent_halts"] = day["roster"]
    a = compare(manifest(config), tmp_path)["products"][0]
    assert a["expected"] == 0
    assert a["coverage_pct"] is a["worst_coverage"] is a["all_slices_met"] is None


@pytest.mark.parametrize("case", ["extra", "renamed", "symlink", "wrong_config", "unopened"])
def test_rejects_unbound_files_and_stale_observations(tmp_path, config, case):
    c = manifest(config)
    first, second, *_ = c.plans(c.sources[0])
    file = record(first, tmp_path)
    if case == "extra":
        (tmp_path / "other.jsonl").write_bytes(file.read_bytes())
    elif case == "renamed":
        file.rename(tmp_path / (second.fingerprint() + ".jsonl"))
    elif case == "symlink":
        target = file.rename(tmp_path / "old.dat")
        file.symlink_to(target)
    elif case == "wrong_config":
        config["sources"][0]["config"] = "changed"
    else:
        config["sources"][0]["availability"] = "unopened"
    with pytest.raises(ValueError):
        compare(manifest(config), tmp_path)


@pytest.mark.parametrize(
    "case",
    ["too_few", "repeat", "order", "large", "changed", "overlap", "phase", "product", "book"],
)
def test_checks_the_whole_grid_before_measuring(config, case):
    days, windows = config["days"], config["windows"]
    if case == "too_few":
        days.pop()
    elif case == "repeat":
        days[1] = days[0]
    elif case == "order":
        days.reverse()
    elif case == "large":
        for day in days:
            day["roster"].extend(["DEMO04", "DEMO05", "DEMO06"])
    elif case == "changed":
        days[1]["roster"].append("DEMO04")
        assert manifest(config | {"scope": "roster"}).scope == "roster"
    elif case == "overlap":
        windows[1]["start"] = "09:30:01"
    elif case == "phase":
        windows[1]["phase"] = "Opening"
    elif case == "product":
        config["sources"][1]["product"] = "demo_a"
    else:
        config["basis"] = "book"
    with pytest.raises(ValueError):
        manifest(config)


def test_overlap_matches_actual_slots_and_keeps_per_product_reports(tmp_path, config):
    c = manifest(config)
    a, b = (next(c.plans(s)) for s in c.sources[:2])
    record(a, tmp_path, omit=0)
    record(b, tmp_path, omit=1)
    base = compare(c, tmp_path)
    paired = compare(c, tmp_path, pair=("DEMO_A", "DEMO_B"))
    joint = paired.pop("overlap")
    assert paired == base
    assert joint["slices"][0] == {
        "day": "2026-12-21",
        "phase": "opening",
        "expected": 4,
        "both": 0,
        "left_only": 2,
        "right_only": 2,
        "neither": 0,
        "both_pct": 0,
        "either_pct": 100,
    }
    assert joint["neither"] == 46
    assert joint["both_pct"] == 0 and joint["either_pct"] == 8
    assert not paired["approved"] and paired["trading_days_credited"] == 0
    assert paired["shared_declared_upstreams"] == {"shared": ["DEMO_A", "DEMO_B"]}


def test_overlap_same_check_must_match_by_symbol_and_quality(tmp_path, config):
    c = manifest(config)
    a, b = (next(c.plans(s)) for s in c.sources[:2])
    fa, fb = record(a, tmp_path), record(b, tmp_path)
    for file, name in ((fa, "DEMO01"), (fb, "DEMO02")):
        rows = [json.loads(line) for line in file.read_text().splitlines()]
        readings = rows[1]["readings"]
        next(r for r in readings if r["symbol"] == name)["source"] = None
        if file == fb:
            readings.reverse()
            rows[2]["readings"].pop()
        file.write_text("".join(json.dumps(item) + "\n" for item in rows))
    pair = ("DEMO_A", "DEMO_B")
    result = compare(c, tmp_path, pair=pair)
    joint = result["overlap"]
    assert (joint["both"], joint["left_only"], joint["right_only"], joint["neither"]) == (
        1,
        2,
        1,
        46,
    )
    assert result["products"][1]["slices"][0]["failures"] == {"bad_clock": 1, "uncovered": 1}
    other = compare(c, tmp_path, pair=pair[::-1])["overlap"]
    assert other["left_only"] == 1 and other["right_only"] == 2 and other["both"] == 1


def test_overlap_independent_halts_can_leave_no_denominator(tmp_path, config):
    for day in config["days"]:
        day["independent_halts"] = day["roster"]
    c = manifest(config)
    series = compare(c, tmp_path, pair=("DEMO_A", "DEMO_B"))["overlap"]
    for item in (series, *series["slices"]):
        assert item["both_pct"] is item["either_pct"] is None
        assert item["expected"] == item["neither"] == 0


@pytest.mark.parametrize("b", ["DEMO_A", "DEMO_C", "DEMO_D", "unknown"])
def test_pair_requires_two_local_sources(tmp_path, config, b):
    with pytest.raises(ValueError):
        compare(manifest(config), tmp_path, pair=("DEMO_A", b))


def test_overlap_rejects_bad_tail_even_when_left_absent(tmp_path, config):
    c = manifest(config)
    b = next(c.plans(c.sources[1]))
    f = record(b, tmp_path)
    f.write_text(f.read_text() + f.read_text().splitlines()[-1] + "\n")
    with pytest.raises(ValueError):
        compare(c, tmp_path, pair=("DEMO_A", "DEMO_B"))


def test_same_marginal_coverage_can_hide_different_blind_spots():
    from .overlap_demo import exercise

    result = exercise()
    assert result["synthetic"] and result["trading_days_credited"] == 0 and not result["approved"]
    for source in result["products"]:
        assert source["coverage_pct"] == 99 and source["all_slices_met"]
    joint = result["overlap"]
    assert (joint["expected"], joint["both"], joint["neither"]) == (5000, 4925, 25)
    for row in joint["slices"]:
        same = row["phase"] == "same"
        assert row["both_pct"] == (99 if same else 98)
        assert row["either_pct"] == (99 if same else 100)
        assert row["left_only"] == row["right_only"] == (0 if same else 5)
        assert row["neither"] == (5 if same else 0)


@pytest.mark.parametrize("kind", ["depth", "price", "watch", "scan"])
def test_pair_respects_single_source_timing_and_complete_book(tmp_path, config, kind):
    from datetime import timedelta

    config.update(purpose=kind, basis="book" if kind == "depth" else "quote")
    c = manifest(config)
    first, second = (next(c.plans(s)) for s in c.sources[:2])
    for plan in [first, second]:
        path = record(plan, tmp_path)
        rows = [json.loads(row) for row in path.read_text().splitlines()]
        for row in rows[1:]:
            if kind == "scan":
                row["scan_ms"] = 11
            for r in row["readings"]:
                r["book"] = "five"
        bad = rows[1]["readings"][0]
        bad["book"] = "partial"
        bad["source"] = (plan.at(0) - timedelta(seconds=31)).isoformat()
        path.write_text("".join(json.dumps(row) + "\n" for row in rows))
    base = compare(c, tmp_path)
    report = compare(c, tmp_path, pair=("DEMO_A", "DEMO_B"))
    counts = report.pop("overlap")["slices"][0]
    # Watch applies an age P95 per slice, without converting a late point to stale.
    assert counts["both"] == (4 if kind == "watch" else 3)
    assert counts["left_only"] == counts["right_only"] == 0
    assert report == base
    assert base["products"][0]["slices"][0]["numeric_target_met"] is False


def test_write_offline_counts_without_raw_readings_or_overwrite(tmp_path, config):
    import re

    from .overlap_report import write_view

    c = manifest(config)
    a = next(c.plans(c.sources[0]))
    record(a, tmp_path)
    result = compare(c, tmp_path, pair=("DEMO_A", "DEMO_B"))
    dest = tmp_path / "view.html"
    write_view(result, dest)
    text = dest.read_text(encoding="utf-8")
    m = re.search(r'<script id="data" type="application/json">([^<]+)</script>', text)
    assert m
    data = json.loads(m.group(1))
    assert data["upstream"] == "same" and not data["synthetic"]
    assert data["rows"][0] == ["2026-12-21", "opening", 0, 4, 0, 0, 0, 2, 0, 1]
    assert "connect-src 'none'" in text and "__PAIR_DATA__" not in text
    assert all(t not in text for t in ("DEMO01", a.fingerprint(), "fixture-v1", str(tmp_path)))
    with pytest.raises(FileExistsError):
        write_view(result, dest)


def test_cli_rejects_pair_without_observations(tmp_path, monkeypatch):
    import sys

    from .source_comparison import main

    monkeypatch.setattr(
        sys, "argv", ["compare", "unused", "--prepare", str(tmp_path / "new"), "--pair", "A", "B"]
    )
    with pytest.raises(SystemExit) as exc:
        main()
    assert exc.value.code == 2
    assert not (tmp_path / "new").exists()
