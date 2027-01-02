"""Rebuild the local report from the original traces. Every displayed cell is auditable."""

import base64
import hashlib
import json

import pytest

from .role_memory import COLUMNS, GROUPS, ROLES
from .role_page import DETAILS, FOLDER, compact, render


def recorded(name="processes"):
    return json.loads((FOLDER / name / "summary.json").read_bytes())


def test_process_page_replays_all_roles_and_windows():
    text = render(FOLDER)
    assert (FOLDER / "process-split.html").read_bytes() == text.encode()
    assert text.count("<script>") == text.count("</script>") == 1
    script = text.partition("<script>")[2].partition("</script>")[0]
    sig = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{sig}'" in text
    assert "__PROCESS_REPORT__" not in text and "__SCRIPT_HASH__" not in text
    for policy in ("default-src", "img-src", "connect-src", "base-uri", "form-action"):
        assert f"{policy} 'none'" in text
    trials = json.loads(script.partition("const trials = ")[2].partition("\n")[0])
    assert set(trials) == {"first", "reverse"}
    check_trial(trials["first"], recorded())
    check_trial(trials["reverse"], recorded("processes-reverse"))
    assert len({g["digest"] for v in trials.values() for g in v["groups"].values()}) == 8


def check_trial(data, original):
    assert set(data) == {"groups", "paired"}
    assert set(data["groups"]) == set(GROUPS)
    for name, record in data["groups"].items():
        full = original["groups"][name]
        assert record["digest"] == full["sha256_jsonl"]
        assert record["ticks"] == full["ticks"]
        assert record["missing"] == sum(len(full[k]["missed"]) for k in DETAILS[-2:])
        assert record["unusual_counts"] == len(full["unusual_counts"])
        for kind in ("missing", "extra"):
            assert record["service_" + kind] == full["service_change_" + kind]
        assert record["changes"] == {k: len(full["role_changes"][k]) for k in ROLES}
        assert set(record["timing"]) == set(DETAILS)
        for key, values in record["timing"].items():
            assert set(values) == {"count", "median", "p95", "p99", "max"}
            assert all(full[key][k] == v for k, v in values.items())
        assert set(record["memory"]) == set(ROLES) | {"all"}
        for role, measurements in record["memory"].items():
            assert set(measurements) == set(COLUMNS)
            for column, values in measurements.items():
                expected = full["memory"][role][column]
                assert len(values["hourly"]) == 8
                assert set(values) == {
                    "after_warmup",
                    "last_30",
                    "earlier_30",
                    "delta",
                    "earlier_delta",
                    "sum_delta_30",
                    "hourly",
                    "peak_idle",
                    "peak_review",
                    "idle_minus_review",
                }
                for k, v in values.items():
                    assert v == (expected[k]["median"] if k == "idle_minus_review" else expected[k])
    assert set(data["paired"]) == {"native", "inline"}
    for mode, pair in data["paired"].items():
        assert set(pair) == {"first_us", "last_us"}
        for key, values in pair.items():
            assert set(values) == {"median", "faster", "slower", "same"}
            assert all(original["paired"][mode][key][k] == v for k, v in values.items())
            assert sum(values[k] for k in ("faster", "slower", "same")) == 120


def test_process_page_blocks_repeated_partial_or_swapped_versions():
    trials = recorded()
    groups = trials["groups"]
    groups["p19-native"]["sha256_jsonl"] = groups["p19-inline"]["sha256_jsonl"]
    with pytest.raises(ValueError, match="Repeated"):
        compact(trials)
    for k, v in (
        ("cycles", 479),
        ("restarts", 23),
        ("reviews", 119),
        ("secondary", 95),
        ("picker", "inline"),
        ("ms", 28_740_000),
        ("version", GROUPS["p198-native"][0]),
    ):
        trials = recorded()
        trials["groups"]["p19-native"][k] = v
        with pytest.raises(ValueError):
            compact(trials)
    trials = recorded()
    trials["groups"].pop("p198-native")
    with pytest.raises(ValueError):
        compact(trials)


def test_process_page_requires_distinct_traces_across_rounds(monkeypatch):
    from . import role_page

    trial = recorded()
    monkeypatch.setattr(role_page, "report", lambda _: trial)
    with pytest.raises(ValueError, match="Repeated trace"):
        render(FOLDER)
