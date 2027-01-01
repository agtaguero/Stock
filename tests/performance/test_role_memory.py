"""Use synthetic counters only. Running the full study always requires separate test displays."""

import json
from pathlib import Path

import pytest

from .inputs_p19 import serialize, summary
from .role_memory import GROUPS, ROLES, SNAPSHOTS, group_summary, paired, report, verify_roles
from .test_inputs_p19 import example, get


def make_role_sample(key="p198-native"):
    version, method = GROUPS[key]
    rows = example("p19-" + method)
    rows[0]["version"] = version
    for row in rows:
        if row["phase"] in SNAPSHOTS:
            memory = {
                name: [n, 40_000 * n, 30_000 * n, 9000 * n, 999 * n, 28_000 * n, 10 * n, 40 * n]
                for name, n in ROLES.items()
            }
            memory["main"] = [1, 60_000, 40_000, 18_000, 1999, 30_000, 29, 64]
            extra = row["cycle"]
            memory["renderer"][1] += extra
            memory["renderer"][2] += extra
            row["roles"] = {"changed": ["server"] if extra % 20 == 1 else [], "memory": memory}
    return rows


def test_common_timing_matches_old_study_exactly_and_old_entry_is_still_version_bound():
    sample = make_role_sample("p19-inline")
    out = group_summary(sample, "p19-inline")
    core = summary(example("p19-inline"), "p19-inline")
    assert {k: out[k] for k in core} == core
    assert out["role_changes"]["server"] == list(range(1, 481, 20))
    assert not out["service_change_missing"] and not out["service_change_extra"]
    assert not out["unusual_counts"]
    assert out["memory"]["renderer"]["pssKiB"]["sum_delta_30"] == 445 * 30
    assert out["memory"]["all"]["pssKiB"]["delta"] == 445
    assert out["memory"]["renderer"]["anonKiB"]["earlier_delta"] == 439
    assert out["memory"]["main"]["pssKiB"]["delta"] == 0
    assert out["memory"]["main"]["privateKiB"]["hourly"] == [30_000] * 8
    assert out["memory"]["server"]["pssKiB"]["idle_minus_review"]["count"] == 120
    sample = example("p19-native")
    sample[0]["version"] = GROUPS["p198-native"][0]
    with pytest.raises(ValueError):
        summary(sample, "p19-native")


def test_extra_process_or_missed_replacement_is_marked_not_suppressed():
    rows = make_role_sample()
    row = get(rows, "idle", 1)
    row["roles"]["changed"] = ["renderer"]
    row["roles"]["memory"]["renderer"][0] = 2
    row["processes"] += 1
    get(rows, "idle", 3)["roles"]["changed"] = ["utility", "server"]
    info = group_summary(rows, "p198-native")
    assert info["service_change_missing"] == [1]
    assert info["service_change_extra"] == [3]
    assert info["role_changes"]["renderer"] == [1]
    assert info["unusual_counts"] == [["idle", 1, "renderer", 2]]


@pytest.mark.parametrize(
    "bad",
    [
        lambda r: r.pop("roles"),
        lambda r: r["roles"].update(command="private"),
        lambda r: r["roles"]["changed"].append("invalid"),
        lambda r: r["roles"]["changed"].extend(["renderer", "renderer"]),
        lambda r: r["roles"]["memory"].update({"pid": [0] * 8}),
        lambda r: r["roles"]["memory"].pop("utility"),
        lambda r: r["roles"]["memory"]["server"].__setitem__(0, True),
        lambda r: r["roles"]["memory"]["server"].__setitem__(0, 2),
        lambda r: r["roles"]["memory"]["main"].__setitem__(5, 999999),
        lambda r: r["roles"]["memory"]["gpu"].__setitem__(4, -1),
        lambda r: r["roles"]["memory"]["main"].__setitem__(3, 0),
        lambda r: r["roles"]["memory"]["main"].__setitem__(2, 40002),
        lambda r: r["roles"]["memory"]["main"].__setitem__(6, 29.0),
        lambda r: r["roles"]["memory"]["main"].__setitem__(7, 2**40),
        lambda r: r.update(pssKiB=1),
        lambda r: r.update(descriptors=1),
        lambda r: r.update(threads=1),
        lambda r: r.update(processes=1),
    ],
)
def test_reject_unknown_field_or_inconsistent_total(bad):
    row = make_role_sample()[0]
    bad(row)
    with pytest.raises(ValueError):
        verify_roles(row)


@pytest.mark.parametrize(
    "bad",
    [
        lambda rows: rows.pop(),
        lambda rows: rows[1].update(roles=rows[0]["roles"]),
        lambda rows: rows[0].update(version=GROUPS["p19-native"][0]),
        lambda rows: get(rows, "idle", 451).pop("roles"),
        lambda rows: get(rows, "review", 1).update(processLabel="private"),
        lambda rows: get(rows, "playing", 71).update(subscriptions=0),
        lambda rows: get(rows, "review", 17).update(queries=[100]),
        lambda rows: get(rows, "idle", 231).update(updates=[]),
    ],
)
def test_no_incomplete_runs_or_relaxed_original_checks(bad):
    rows = make_role_sample()
    bad(rows)
    with pytest.raises(ValueError):
        group_summary(rows, "p198-native")


def test_difference_uses_one_pair_per_review():
    old = [[200, 70]] * 120
    new = [[202, 70], [203, 60]] + [[184, 77]] * 118
    out = paired(old, new)
    assert out["first_us"]["median"] == -16
    assert out["first_us"]["slower"] == 2
    assert out["first_us"]["slowest_cycles"] == [5]
    assert out["last_us"]["same"] == 1
    with pytest.raises(ValueError):
        paired(old, new[1:])


def test_counters_only_round_trip(tmp_path: Path):
    for key in GROUPS:
        (tmp_path / (key + ".jsonl")).write_bytes(serialize(make_role_sample(key)))
    dest = tmp_path / "public"
    result = report(tmp_path, dest)
    assert report(dest) == result
    with pytest.raises(FileExistsError):
        report(tmp_path, dest)
    result["groups"]["p198-native"]["memory"]["renderer"]["pssKiB"]["delta"] = None
    (dest / "summary.json").write_text(json.dumps(result))
    with pytest.raises(ValueError):
        report(dest)
