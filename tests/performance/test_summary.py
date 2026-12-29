from copy import deepcopy

import pytest

from .http_mix import Record
from .summary import (
    BARS,
    BOOT_STAGES,
    MINIMUM,
    desktop,
    history,
    local_load,
    mixed,
    scale,
    soak,
    startup,
    stream,
)


def desktop_sample():
    rows = []
    for name, count in MINIMUM.items():
        rows.extend(
            {"name": name, "status": "ok", "ms": 21, "ready_ms": 9, "next_ms": 26}
            for _ in range(count)
        )
    rows.append({"name": "animation", "kind": "switch", "intervals_ms": [16.7, 16.6, 28, 73]})
    return [*rows, {"name": "end"}]


@pytest.mark.parametrize("bad", [None, False, -1, "1", float("inf"), float("nan")])
def test_desktop_rejects_invalid_elapsed_times(bad):
    rows = desktop_sample()
    rows[0]["ms"] = bad
    with pytest.raises(ValueError, match="invalid time"):
        desktop(rows)


def test_desktop_preserves_failures_brackets_and_separate_frames():
    rows = desktop_sample()
    profile = desktop(rows)
    assert profile["completed"]
    assert profile["summary"]["drag.ready_ms"]["p95_ms"] == 9
    assert profile["summary"]["drag.next_ms"]["p95_ms"] == 26
    assert profile["animations"]["switch"]["over_25ms"] == 2
    assert profile["animations"]["switch"]["over_50ms"] == 1
    assert not desktop(rows[:-1])["completed"]
    rows.insert(2, {"name": "switch", "status": "timeout"})
    report = desktop(rows)
    assert not report["completed"]
    assert report["summary"]["switch.ready_ms"]["timeouts"] == 1
    assert report["summary"]["switch.next_ms"]["valid"] == 100


def test_desktop_clock_stages_do_not_replace_total_search_time():
    rows = desktop_sample()
    rows[-1]["timed_launch"] = True
    with pytest.raises(ValueError, match="desktop launch"):
        desktop(rows)
    for row in rows:
        if row["name"] in ("first_launch", "launch"):
            row.update(visible_ms=7, pre_search_ms=13)
    rows[0]["ms"], rows[1]["ms"], rows[2]["ms"] = 6000, 5100, 5000
    result = desktop(rows)
    assert result["completed"]
    assert result["launch_over_5s"] == 1
    assert result["summary"]["first_launch.visible_ms"]["valid"] == 1
    assert result["summary"]["launch.pre_search_ms"]["median_ms"] == 13
    assert result["summary"]["launch"]["p95_ms"] == 5000
    rows[2]["visible_ms"] = 14
    with pytest.raises(ValueError, match="desktop launch"):
        desktop(rows)
    rows[2] = {"name": "launch", "status": "timeout"}
    assert not desktop(rows)["completed"]


def test_startup_checks_process_order_and_sums_before_percentiles():
    rows = [
        {
            "name": "startup",
            "number": i + 1,
            "data": {
                k: dict(wall_ms=10 if i == j else 1, process_ms=1)
                for j, k in enumerate(BOOT_STAGES)
            },
        }
        for i in range(20)
    ]
    rows.append(dict(name="end", samples=20))
    result = startup(rows)
    assert result["completed"]
    assert result["summary"]["total.wall_ms"]["p95_ms"] == len(BOOT_STAGES) + 9
    assert result["summary"]["entry.wall_ms"]["p95_ms"] == 1
    assert not startup(rows[:-1])["completed"]
    with pytest.raises(ValueError, match="reordered"):
        startup(rows[1:])
    rows[0]["data"]["storage"]["wall_ms"] = -1
    with pytest.raises(ValueError, match="counter"):
        startup(rows)
    del rows[0]["data"]["storage"]
    with pytest.raises(ValueError, match="reordered"):
        startup(rows)


def test_scale_separates_controls_and_checks_frame_accounting():
    modes = ("regular", "reduced", "static")
    rows = [
        dict(
            name="scale",
            round=i,
            mode=modes[(i + j) % 3],
            intervals_ms=[16, 16, 68],
            elapsed_ms=100,
            queued_ms=2,
            renderer_main_ms=4 + j,
            tasks_ms=[[12, 56]],
            slow_ms=[[24, 68, 6, 25, 1, 0]],
        )
        for i in range(10)
        for j in range(3)
    ]
    rows.append(dict(name="end", rounds=10, iterations=10))
    result = scale(rows)
    assert result["completed"]
    assert result["modes"]["regular"]["over_25ms"] == 10
    assert result["modes"]["static"]["max_task_ms"] == 56
    assert result["modes"]["reduced"]["frames"]["p95_ms"] == 68
    assert not scale(rows[:-1])["completed"]
    assert not scale(rows[:3] + [dict(rows[-1], rounds=1)])["completed"]
    with pytest.raises(ValueError, match="reordered"):
        scale(rows[1:])
    for bad in (dict(elapsed_ms=120), dict(queued_ms=-1), dict(slow_ms=[[0, 1]])):
        with pytest.raises(ValueError, match="invalid"):
            scale([dict(rows[0], **bad), *rows[1:]])


def telemetry():
    def sample(i, phase, ms):
        return dict(
            phase=phase,
            ms=ms,
            cycle=i,
            secondary=(i + 4) // 5,
            restarts=(i + 19) // 20,
            ticks=i * 30,
            windows=2 if phase == "multiple" else 1,
            subscriptions=1 if phase == "playing" else 0,
            workerBusy=False,
            processes=7,
            threads=74,
            descriptors=308,
            pssKiB=410_000 + i,
        )

    rows = [sample(0, "start", 0)]
    for i in range(1, 481):
        rows.append(sample(i, "playing", i * 60_000 - 58_000))
        if (i - 1) % 5 == 0:
            rows.append(sample(i, "multiple", i * 60_000 - 26_000))
        rows.append(sample(i, "idle", i * 60_000))
    rows.extend((sample(480, "end", 28_800_100), sample(480, "closed", 28_801_000)))
    return rows


def test_eight_hours_requires_clean_shutdown_and_unbroken_cycle_records():
    rows = telemetry()
    result = soak(rows)
    assert result["completed_8h"]
    assert len(result["idle_per_60_cycles"]) == 8
    assert result["idle_after_warmup"]["pssKiB"]["min"] == 410_006
    assert result["idle_last_30"]["pssKiB"]["min"] == 410_451
    assert not soak(rows[:-1])["completed_8h"]
    assert not soak(rows[:3] + rows[4:])["completed_8h"]
    wrong = deepcopy(rows)
    wrong[3]["subscriptions"] = 1
    assert not soak(wrong)["completed_8h"]
    wrong = deepcopy(rows)
    wrong[-3]["cycle"] = 100
    assert not soak(wrong)["completed_8h"]
    wrong = deepcopy(rows)
    wrong[5]["ms"] = 1
    with pytest.raises(ValueError):
        soak(wrong)
    early = [{**row, "ms": row["ms"] // 2} for row in rows]
    assert not soak(early)["completed_8h"]


def test_stream_report_checks_sequence_restarts_and_incomplete_runs():
    rows = [
        dict(
            name="stream",
            status="ok",
            work_ms=2,
            ipc_ms=3,
            render_ms=20,
            detail_headers_ms=5 if i == 0 else None,
            ready_ms=25,
            next_ms=35,
            sequence=18129 + i,
        )
        for i in range(100)
    ]
    rows.extend(
        dict(
            name="service_recovery",
            status="ok",
            restart_ms=1300,
            ipc_ms=1210,
            ready_ms=1228,
            next_ms=1240,
            total_ms=2540,
            extra=1,
            sequence=18230 + i * 2,
        )
        for i in range(20)
    )
    rows.append(dict(name="end", status="ok", samples=100, restarts=20))
    result = stream(rows)
    assert result["completed"] and result["full_detail_requests"] == 1
    assert result["summary"]["service_recovery.next_ms"]["p95_ms"] == 1240
    instrumented = [{**r, "thread_ms": 1.2, "wall_ms": 2.1} for r in rows[:100]]
    observed = stream(instrumented + rows[100:])
    assert observed["completed"] and observed["worker_timing_samples"] == 100
    assert observed["summary"]["stream.thread_ms"]["median_ms"] == 1.2
    assert not stream(instrumented[:99] + rows[99:])["completed"]
    with pytest.raises(ValueError):
        stream([{**rows[0], "wall_ms": 2}])
    assert not stream(rows[:-1])["completed"]
    assert not stream([*rows[:-1], {"name": "service_recovery", "status": "timeout"}])["completed"]
    with pytest.raises(ValueError):
        stream(rows[:1] + rows[2:])
    with pytest.raises(ValueError):
        stream([{**rows[0], "render_ms": 21}])


def test_history_requires_ordered_pairs_correct_ranges_and_entire_process_count():
    rows = [
        dict(name=f"{phase}.{p}", status="ok", index=i, run=r + 1, ms=2.1, n=BARS[p])
        for r in range(100)
        for i in range(len(BARS))
        for p in (list(BARS)[(r + i) % len(BARS)],)
        for phase in ("first", "repeat")
    ]
    rows.append({"name": "end", "samples": 100})
    assert history(rows)["completed"]
    assert history(rows)["summary"]["first.5d"]["valid"] == 100
    assert not history(rows[:-1])["completed"]
    assert not history(rows[1:])["completed"]
    timed = rows[:-1]
    for i in reversed(range(100)):
        timed.insert(
            i * 10,
            dict(name="launch", run=i + 1, status="ok", ms=5100 + i, visible_ms=4950 + i),
        )
    timed.append(dict(name="end", samples=100, timed_launch=True))
    result = history(timed)
    assert result["completed"] and result["summary"]["launch"]["valid"] == 100
    assert result["launch_over_5s"] == 100 and result["visible_over_5s"] == 49
    assert result["summary"]["visible"]["p95_ms"] == 5044
    assert not history(timed[1:])["completed"]
    assert not history([*rows[:-1], timed[-1]])["completed"]
    timed[0], timed[1] = timed[1], timed[0]
    assert not history(timed)["completed"]
    timed[1]["visible_ms"] = 5200
    with pytest.raises(ValueError):
        history(timed)
    failed = history([*rows[:70], dict(name="launch", status="timeout", run=8)])
    assert not failed["completed"] and failed["summary"]["launch"]["timeouts"] == 1
    rows[0]["n"] = 214
    assert not history(rows)["paired"]
    rows[0]["n"] = 213
    rows[8], rows[9] = rows[9], rows[8]
    assert not history(rows)["paired"]
    rows[8], rows[9] = rows[9], rows[8]
    rows[9] = {"name": "repeat.month", "status": "timeout", "run": 1}
    report = history(rows)
    assert not report["completed"]
    assert report["summary"]["repeat.month"]["timeouts"] == 1


def concurrent_load_sample():
    rows = []
    resource = dict(name="resource", pssKiB=400_000, threads=60, descriptors=300, processes=9)
    for phase in ("baseline", "backfill", "factor", "stress"):
        busy = phase != "baseline"
        rows.append(dict(resource, phase=phase + "-active", busy=busy))
        if busy:
            rows.append(dict(name="job", kind=phase, status="ok", ms=870))
        rows.extend(
            dict(
                name="switch",
                phase=phase,
                attempt=i,
                confirmed=i <= 100,
                ready_ms=18,
                next_ms=35,
                follow_ms=52,
                status="ok",
            )
            for i in range(1, 102)
        )
    rows.extend(
        dict(name="replay", clock=t, busy=i == 0)
        for i, t in enumerate(["10:32:59", "10:33:00", "10:33:01", "10:33:05", "10:32:59"])
    )
    rows.extend(
        dict(name="tick", sequence=i + 1, ok=True, interval_ms=1000 if i else None)
        for i in range(100)
    )
    rows.extend(
        [
            dict(resource, phase="recovered", busy=False),
            dict(resource, name="single"),
            dict(name="end", samples=100),
        ]
    )
    return rows


def test_concurrent_load_needs_verified_activity_and_correct_chronology():
    rows = concurrent_load_sample()
    result = mixed(rows)
    assert "research" not in result
    assert result["completed"] and result["summary"]["factor.next_ms"]["valid"] == 100
    assert result["summary"]["factor.unconfirmed.next_ms"]["valid"] == 1
    assert not mixed(rows[:-1])["completed"]
    rows[1]["confirmed"] = False
    assert not mixed(rows)["completed"]
    rows[1]["confirmed"] = True
    rows[-4]["ok"] = False
    assert not mixed(rows)["completed"]
    rows[-4]["sequence"] = 101
    with pytest.raises(ValueError):
        mixed(rows)


def test_timer_keeps_every_slow_event_and_marks_concurrent_driver_windows():
    rows = desktop_sample()
    for row in rows:
        row.update(from_ms=100, until_ms=131)
    next(r for r in rows if r["name"] == "drag").update(from_ms=140, until_ms=306, next_ms=153)
    rows.insert(
        -1,
        dict(
            name="scheduler",
            count=60,
            delayed=1,
            period_ms=10,
            threshold_ms=25,
            max_ms=154.2,
            truncated=False,
            intervals_ms=[[145.01, 299.20]],
        ),
    )
    out = desktop(rows)
    assert out["completed"]
    assert out["summary"]["drag.next_ms"]["valid"] == 100
    assert out["summary"]["drag.next_ms"]["max_ms"] == 153
    assert out["independent_timer"]["events"]["drag"] == {
        "samples": 100,
        "overlaps": 1,
        "max_next_ms_during_overlap": 153,
    }
    assert out["independent_timer"]["events"]["search"]["overlaps"] == 0
    rows[-2]["intervals_ms"] = [[98, 70]]
    with pytest.raises(ValueError):
        desktop(rows)


def research_sample():
    rows = concurrent_load_sample()
    plan = 0
    for row in rows:
        if row["name"] == "switch":
            if row["attempt"] == 1:
                plan += 1
            row.update(
                planBefore=plan,
                planAfter=plan if row["confirmed"] else None,
                sameWorkerState=True,
            )
    rows[-1]["research"] = dict(plans=4, settled=8, reports=8, expenseFen=0)
    return rows


def test_three_windows_and_research_must_overlap_for_each_confirmed_switch():
    rows = research_sample()
    result = mixed(rows)
    assert result["completed"]
    assert result["research"]["boundaries"] == {"plan_finished": 4}
    rows[1].update(planAfter=None, confirmed=False)
    with pytest.raises(ValueError, match="sample"):
        mixed(rows)
    rows[-1].pop("research")
    with pytest.raises(ValueError, match="totals"):
        mixed(rows)


@pytest.mark.parametrize(
    "patch",
    [
        dict(planBefore=0),
        dict(planAfter=None),
        dict(planAfter=2),
        dict(sameWorkerState=False),
        dict(sameWorkerState=1),
    ],
)
def test_bad_overlap_does_not_count_as_a_confirmed_sample(patch):
    rows = research_sample()
    rows[1].update(patch)
    with pytest.raises(ValueError, match="sample"):
        mixed(rows)


@pytest.mark.parametrize("patch", [dict(reports=7), dict(settled=9), dict(expenseFen=1)])
def test_three_window_run_rejects_missing_reports_and_real_expense(patch):
    rows = research_sample()
    rows[-1]["research"].update(patch)
    with pytest.raises(ValueError, match="expense"):
        mixed(rows)


def load_logs(local=False) -> list[Record]:
    logs: list[Record] = [
        dict(phase="setup", local=local, rows=20000, symbols=5000, bytes=1200000, samples=100)
    ]
    for phase in ("quiet", "file", "both", "model") if local else ("quiet", "file"):
        if phase in ("both", "model"):
            logs.append(dict(phase=phase, kind="model", ms=1700))
        if phase in ("both", "file"):
            logs.append(dict(phase=phase, kind="file", ms=410))
        logs.extend(
            dict(
                phase=phase,
                kind="frame",
                sequence=18129 + i,
                ready_ms=11,
                next_ms=28 if i else 77,
                interval_ms=1000 if i else None,
                file=phase in ("file", "both") and i > 0,
                model=phase in ("both", "model") and i < 99,
            )
            for i in range(100)
        )
        logs.append(
            dict(
                phase=phase,
                kind="complete",
                frames=100,
                files=int(phase in ("file", "both")),
                probes=int(phase in ("both", "model")),
                pssKiB=500000,
                threads=80,
                descriptors=300,
                processes=7,
            )
        )
    logs.append(dict(phase="end", samples=100, local=local))
    return logs


def test_concurrent_tree_samples_are_fixed_to_elapsed_phase_time():
    rows = load_logs(True)
    assert "process_observations" not in local_load(rows)
    rows[0]["sampleTree"] = True
    for row in rows:
        if row.get("kind") == "complete":
            row["observation"] = {
                "duration_ms": 100150,
                "samples": [
                    dict(
                        ms=5000 + 10000 * i + i,
                        pssKiB=310000 + i,
                        threads=80,
                        descriptors=290,
                        processes=7,
                        cost_ms=11,
                    )
                    for i in range(10)
                ],
            }
    metrics = local_load(rows)["process_observations"]
    assert list(metrics) == ["quiet", "file", "both", "model"]
    assert metrics["both"] == dict(
        duration_ms=100150, count=10, peak_pssKiB=310009, cost_ms=110, max_lag_ms=9
    )
    for kind in (
        "marker",
        "missing",
        "earlier",
        "short",
        "bool",
        "extra",
        "total",
        "cost",
        "foreign",
    ):
        copy = deepcopy(rows)
        original = next(r for r in copy if r.get("kind") == "complete" and r["phase"] == "file")
        obs = original["observation"]
        points = obs["samples"]
        if kind == "marker":
            del copy[0]["sampleTree"]
        if kind == "missing":
            points.pop()
        if kind == "earlier":
            points[3]["ms"] = points[2]["ms"]
        if kind == "short":
            obs["duration_ms"] = 98000
        if kind == "bool":
            points[1]["threads"] = True
        if kind == "extra":
            points[2]["path"] = "bad"
        if kind == "total":
            del original["observation"]
        if kind == "cost":
            points[-1]["cost_ms"] = 9000
        if kind == "foreign":
            copy[1]["observation"] = obs
        with pytest.raises(ValueError, match="observation"):
            local_load(copy)


def test_local_pressure_keeps_boundary_frames_but_rejects_dropped_ticks_and_false_overlap():
    logs = load_logs()
    result = local_load(logs)
    assert result["completed"]
    assert result["overlap_frames"] == {"quiet": 100, "file": 99}
    assert result["summary"]["file.next"]["max_ms"] == 77
    assert result["summary"]["file.ipc_spacing"]["max_ms"] == 1049
    assert result["cadence"]["file"] == {
        "intervals": 99,
        "expected_ms": 99000,
        "ipc_drift_ms": 49,
        "display_drift_ms": 0,
        "peak_abs_ipc_drift_ms": 49,
        "peak_abs_display_drift_ms": 0,
        "min_ipc_gap_ms": 1000,
        "min_display_gap_ms": 1000,
    }
    impossible = deepcopy(logs)
    impossible[2]["next_ms"] = 1078
    with pytest.raises(ValueError, match="invalid measurement"):
        local_load(impossible)
    assert result["summary"]["file.overlap"]["max_ms"] == 28
    assert not local_load(logs[:-1])["completed"]
    with pytest.raises(ValueError, match="missing demo tick"):
        local_load(logs[:1] + logs[2:])
    logs[2]["model"] = True
    with pytest.raises(ValueError, match="invalid load overlap"):
        local_load(logs)


def test_model_pressure_requires_joint_coverage_and_confirms_every_operation():
    logs = load_logs(True)
    report = local_load(logs)
    assert report["completed"]
    assert report["overlap_frames"] == {"quiet": 100, "file": 99, "both": 98, "model": 99}
    assert report["summary"]["both.model"]["median_ms"] == 1700
    failed = deepcopy(logs)
    failed[-2]["probes"] = 0
    with pytest.raises(ValueError, match="incomplete local phase"):
        local_load(failed)
    missing = [x for x in logs if x.get("kind") != "model"]
    with pytest.raises(ValueError, match="incomplete local phase"):
        local_load(missing)
    for row in logs:
        if row["phase"] == "both" and row["kind"] == "frame":
            row["model"] = not row["file"]
    report = local_load(logs)
    assert not report["completed"]
    assert report["summary"]["both.next"]["valid"] == 100


def test_two_file_pressure_reports_a_midstream_stall_even_when_endpoints_match():
    logs = load_logs()
    assert local_load(logs)["workload"] == "preview"
    logs[0]["workload"] = logs[-1]["workload"] = "compare"
    frames = [x for x in logs if x["phase"] == "quiet" and x.get("kind") == "frame"]
    frames[34]["interval_ms"] += 125
    frames[35]["interval_ms"] -= 125
    result = local_load(logs)
    assert result["workload"] == "compare" and result["completed"]
    assert result["cadence"]["quiet"]["peak_abs_display_drift_ms"] == 125
    assert result["cadence"]["quiet"]["display_drift_ms"] == 0
    logs[-1]["workload"] = "preview"
    with pytest.raises(ValueError):
        local_load(logs)
    logs[0]["workload"] = "unknown"
    with pytest.raises(ValueError, match="unknown file workload"):
        local_load(logs)


def test_file_soak_requires_every_fifth_review_after_window_close():
    raw = telemetry()
    raw[0]["reviewFiles"] = True
    assert not soak(raw)["completed_8h"]
    logs = []
    for row in raw:
        logs.append(row)
        if row["phase"] == "multiple":
            logs.append(dict(row, phase="review", windows=1, ms=row["ms"] + 2000))
    result = soak(logs)
    assert (
        result["completed_8h"] and result["review_files"] and result["verified_file_reviews"] == 96
    )
    assert not soak(logs[:3] + logs[4:])["completed_8h"]
    for edit in (dict(cycle=2), dict(subscriptions=1), dict(ticks=2), dict(windows=2)):
        assert not soak(logs[:3] + [dict(logs[3], **edit)] + logs[4:])["completed_8h"]
    logs[0]["reviewFiles"] = False
    assert not soak(logs)["completed_8h"]


def test_disclosure_soak_requires_matching_rows_and_fields_in_every_review():
    rows = telemetry()
    rows[0].update(reviewFiles=True, disclosures=True)
    samples = []
    for row in rows:
        samples.append(row)
        if row["phase"] == "multiple":
            samples.append(
                dict(
                    row,
                    phase="review",
                    windows=1,
                    ms=row["ms"] + 2000,
                    statementRows=4000,
                    comparedFields=5,
                )
            )
    result = soak(samples)
    assert result["completed_8h"] and result["disclosure_comparisons"] == 96
    for bad in [dict(statementRows=3999), dict(comparedFields=5.0), dict(comparedFields=0)]:
        invalid = samples[:3] + [dict(samples[3], **bad)] + samples[4:]
        assert not soak(invalid)["completed_8h"]
    samples[0]["disclosures"] = False
    assert not soak(samples)["completed_8h"]
    samples[0].update(reviewFiles=False, disclosures=True)
    with pytest.raises(ValueError):
        soak(samples)


def test_reference_soak_requires_both_file_reviews_and_precise_discrepancy_counts():
    rows = telemetry()
    rows[0].update(reviewFiles=True, disclosures=True, references=True)
    trace = []
    for row in rows:
        trace.append(row)
        if row["phase"] == "multiple":
            trace.append(
                dict(
                    row,
                    phase="review",
                    windows=1,
                    ms=row["ms"] + 2000,
                    statementRows=4000,
                    comparedFields=5,
                    referenceRows=20000,
                    discrepancies=5000,
                    missingReferences=5000,
                    differenceExamples=6,
                )
            )
    result = soak(trace)
    assert result["completed_8h"] and result["reference_previews"] == 96
    for key in ("referenceRows", "discrepancies", "missingReferences", "differenceExamples"):
        for value in (0, None, float(trace[3][key]), trace[3][key] + 1):
            wrong = trace[:3] + [{**trace[3], key: value}] + trace[4:]
            assert not soak(wrong)["completed_8h"]
    assert not soak([dict(trace[0], references=False)] + trace[1:])["completed_8h"]
    assert not soak(trace[:-1] + [dict(trace[-1], referenceRows=20000)])["completed_8h"]
    with pytest.raises(ValueError):
        soak([dict(trace[0], disclosures=False)] + trace[1:])


@pytest.mark.parametrize("kind", ["income", "disclosures"])
def test_statement_load_requires_both_files_and_zero_saved_editions(kind):
    rows = load_logs(True)
    rows[0].update(
        workload=kind, rows=4000, symbols=2000, filesPerJob=2, fieldsPerRow=5, editions=0
    )
    rows[-1]["workload"] = kind
    for row in rows:
        if row.get("kind") == "complete":
            row.update(checkedRows=row["files"] * 4000, editions=0)
    result = local_load(rows)
    assert result["completed"] and result["workload"] == kind
    for key, val in (
        ("fieldsPerRow", 4),
        ("filesPerJob", 1),
        ("editions", False),
        ("symbols", 5000),
        ("rows", 2000),
        ("rows", 4000.0),
    ):
        bad = deepcopy(rows)
        bad[0][key] = val
        with pytest.raises(ValueError):
            local_load(bad)
    for key, val in (
        ("editions", 1),
        ("editions", False),
        ("checkedRows", 0),
        ("checkedRows", 4000.0),
    ):
        bad = deepcopy(rows)
        next(r for r in bad if r.get("kind") == "complete" and r["phase"] == "both")[key] = val
        with pytest.raises(ValueError, match="incomplete statement"):
            local_load(bad)
    bad = deepcopy(rows)
    bad[0]["workload"] = bad[-1]["workload"] = "preview"
    with pytest.raises(ValueError, match="unexpected statement"):
        local_load(bad)
