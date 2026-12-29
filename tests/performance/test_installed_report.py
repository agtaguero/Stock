"""Reject missing, reused and incomplete runs before showing a desktop comparison."""

import base64
import hashlib
import json

import pytest

from . import installed_report as report
from . import summary
from .test_summary import concurrent_load_sample, desktop_sample


def app_logs(seed):
    rows = desktop_sample()[:-2]
    for row in rows:
        if row["name"] in ("first_launch", "launch"):
            row.update(visible_ms=4, pre_search_ms=12, ms=300 + seed)
        if row["name"] == "load_mount":
            row["pssKiB"] = 450000
    return [
        dict(name="warmup", pssKiB=420000),
        *rows,
        *(dict(name="animation", kind=k, intervals_ms=[16, 18, 52]) for k in report.ANIMATIONS),
        dict(name="end", timed_launch=True, pssKiB=400000),
    ]


def change_scale(seed):
    return [
        *(
            dict(
                name="scale",
                round=i,
                mode=report.SCALE[(i + j) % 3],
                intervals_ms=[20, 80 + seed],
                elapsed_ms=100 + seed,
                renderer_main_ms=5,
                queued_ms=1,
                tasks_ms=[],
                slow_ms=[],
            )
            for i in range(10)
            for j in range(3)
        ),
        dict(name="end", rounds=10, iterations=10),
    ]


def three_windows(seed):
    rows = concurrent_load_sample()
    for row in rows:
        if row["name"] == "switch":
            row["next_ms"] = 30 + seed if row["confirmed"] else 100 + seed
    return rows


def readings(seed):
    periods = list(summary.BARS)
    rows = []
    for r in range(100):
        rows.append(dict(name="launch", run=r + 1, status="ok", ms=1000, visible_ms=900))
        for i in range(5):
            p = periods[(i + r) % 5]
            for action in ("first", "repeat"):
                rows.append(
                    dict(
                        name=action + "." + p,
                        run=r + 1,
                        status="ok",
                        ms=2 + seed,
                        index=i,
                        n=summary.BARS[p],
                    )
                )
    return [*rows, dict(name="end", samples=100, timed_launch=True)]


def connection(seed):
    return [
        *(
            dict(
                name="stream",
                status="ok",
                sequence=18129 + i,
                work_ms=2,
                ipc_ms=1,
                render_ms=4,
                detail_headers_ms=None,
                ready_ms=7,
                next_ms=20 + seed,
            )
            for i in range(100)
        ),
        *(
            dict(
                name="service_recovery",
                status="ok",
                sequence=18229 + i,
                restart_ms=900,
                ipc_ms=100,
                ready_ms=200,
                next_ms=220,
                total_ms=1120,
            )
            for i in range(20)
        ),
        dict(name="end", status="ok", samples=100, restarts=20),
    ]


def save(path, rows, checker):
    rows[0]["note"] = "</script>PRIVATE"
    path.parent.mkdir(exist_ok=True, parents=True)
    path.with_suffix(".jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows))
    path.with_suffix(".json").write_text(json.dumps(checker(rows)))


def populate(root):
    for i, phase in enumerate(report.PHASES):
        folder = root / ("desktop-" + phase)
        for j, tag in enumerate(report.ORDER):
            for k, fn in [
                ("desktop", app_logs),
                ("mixed", three_windows),
                ("scale", change_scale),
                ("history", readings),
            ]:
                save(folder / f"ubuntu-{tag}-{k}", fn(i * 4 + j), getattr(summary, k))
        save(root / "stream" / ("stream-" + phase), connection(i), summary.stream)


def test_page_follows_abba_order_and_excludes_non_numeric_metadata(tmp_path):
    populate(tmp_path)
    page = report.render(tmp_path)
    assert "PRIVATE" not in page and "__BENCHMARKS__" not in page
    source = page.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(source.encode()).digest()).decode()
    assert f"'sha256-{digest}'" in page
    data, _ = json.JSONDecoder().raw_decode(source.split("const runs = ", 1)[1])
    assert [r["launch"][0] for p in data for r in p["desktop"]] == list(range(300, 308))
    sample = data[1]["desktop"][3]
    assert sample["pss.end"] == [400000 / 1024]
    assert sample["stress.next_ms"] == [37] * 100
    assert sample["stress.next_ms.boundary"] == [107]
    assert sample["frame.switch"] == [16, 18, 52]
    assert sample["scale.static"] == [20, 87] * 10
    assert sample["repeat.month"] == [9] * 100
    assert data[1]["service"]["service_recovery.next_ms"] == [220] * 20


def test_matching_pair_and_fresh_capture_are_required(tmp_path):
    path = tmp_path / "run"
    rows = app_logs(1)
    save(path, rows, summary.desktop)
    seen = set()
    report.read(path, "desktop", seen)
    rows[1]["other"] = "new metadata"
    save(path, rows, summary.desktop)
    with pytest.raises(ValueError, match="reused"):
        report.read(path, "desktop", seen)
    path.with_suffix(".json").write_text("{}")
    with pytest.raises(ValueError, match="inconsistent"):
        report.read(path, "desktop", set())
    save(path, rows[:-1], summary.desktop)
    with pytest.raises(ValueError, match="incomplete"):
        report.read(path, "desktop", set())


@pytest.mark.parametrize("bad", [[], [False], [float("nan")], [-1], ["10"]])
def test_bad_series_are_rejected(bad):
    with pytest.raises(ValueError):
        report.series(bad)


def test_short_or_mistimed_series_are_never_displayed():
    rows = app_logs(2)
    rows[0]["pssKiB"] = True
    with pytest.raises(ValueError, match="PSS"):
        report.desktop(rows)
    rows = app_logs(3)
    rows.insert(-1, rows[-2])
    with pytest.raises(ValueError, match="sequence"):
        report.desktop(rows)
    with pytest.raises(ValueError, match="history launches"):
        report.history(readings(1)[1:])
    with pytest.raises(ValueError, match="10 blocks"):
        report.scale(change_scale(1)[3:])
    with pytest.raises(ValueError, match="count"):
        report.stream(connection(1)[1:])
