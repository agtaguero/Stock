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
