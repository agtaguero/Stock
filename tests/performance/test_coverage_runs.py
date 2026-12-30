"""Check consecutive failures against a separate dense implementation on fictional grids."""

import itertools
import json
import re
from datetime import timedelta
from pathlib import Path

import pytest

from .coverage_runs import CoverageRuns
from .market_sampling import CADENCE, Check, Header, Reading
from .overlap_demo import exercise, scenario
from .overlap_report import write_view
from .source_comparison import Comparison, compare, main

PAIR = ("DEMO_A", "DEMO_B")
FIXTURE = Path(__file__).with_name("fixtures") / "comparison.json"


def grid(rounds, *, purpose="price", roster=("x", "y"), halts=()):
    template = scenario(full=False)
    plan = next(template.plans(template.sources[0]))
    return plan.model_copy(
        update={
            "checks": rounds,
            "purpose": purpose,
            "roster": list(roster),
            "independent_halts": list(halts),
        }
    )


def dense(plan, failures):
    roster = sorted(set(plan.roster) - set(plan.independent_halts))
    hits = [[int(code in row) for row in failures] for code in roster]
    events = []
    for symbol in hits:
        # Isolate runs independently by splitting a dense vector of 0/1 indicators.
        for block in re.finditer("1+", "".join(map(str, symbol))):
            events.append((block.end() - block.start(), block.start()))
    n = len(failures)
    longest = None
    if events:
        length = max(size for size, _ in events)
        starts = [start for size, start in events if size == length]
        start = min(starts)
        last = start + length - 1
        cadence = CADENCE[plan.purpose]

        def iso(i):
            return (plan.start + timedelta(seconds=i * cadence)).isoformat()

        longest = dict(
            checks=length,
            ties=len(starts),
            first_index=start,
            last_index=last,
            first=iso(start),
            last=iso(last),
            next_qualified=iso(last + 1) if last + 1 < n else None,
            span_seconds=(last - start) * cadence,
        )
    width = min(n, 100)
    edges = [(i * n + width - 1) // width for i in range(width + 1)]
    return dict(
        points=sum(map(sum, hits)),
        bins=[sum(map(len, failures[a:b])) for a, b in itertools.pairwise(edges)],
        episodes=len(events),
        affected_symbols=sum(any(s) for s in hits),
        max_simultaneous=max(map(len, failures), default=0),
        open_at_start=sum(s[0] for s in hits),
        open_at_end=sum(s[-1] for s in hits),
        whole_window=sum(all(s) for s in hits),
        longest=longest,
    )


def check(plan, slots):
    runs = CoverageRuns(plan)
    full = set(plan.roster) - set(plan.independent_halts)
    left, right = [], []
    for a, b in slots:
        runs.observe(a, b)
        left.append(a if a is not None else full)
        right.append(b if b is not None else full)
    shared = [a & b for a, b in zip(left, right, strict=True)]
    neither = sum(map(len, shared))
    counts = {
        "neither": neither,
        "left_only": sum(map(len, right)) - neither,
        "right_only": sum(map(len, left)) - neither,
    }
    expected = {
        "eligible": len(full),
        "checks": len(slots),
        "cadence_seconds": CADENCE[plan.purpose],
        "left": dense(plan, left),
        "right": dense(plan, right),
        "neither": dense(plan, shared),
    }
    assert runs.finish(counts) == expected
    assert runs.finish(counts) == expected


def test_every_single_symbol_six_check_pair():
    # Every pair of binary coverage patterns, including ties and window boundaries.
    plan = grid(6, roster=("x",))
    values = (set(), {"x"})
    for slots in itertools.product(tuple(itertools.product(values, repeat=2)), repeat=6):
        check(plan, slots)


def test_two_symbols_and_absent_rounds():
    plan = grid(3, roster=("x", "y", "halt"), halts=("halt",))
    # None is an omitted round, not a round with all readings qualified.
    states = (None, set(), {"x"}, {"y"})
    for slots in itertools.product(tuple(itertools.product(states, repeat=2)), repeat=3):
        check(plan, slots)


@pytest.mark.parametrize("purpose", ["scan", "watch", "depth", "price"])
def test_zero_span_and_sampled_endpoints(purpose):
    check(
        grid(6, purpose=purpose),
        [
            (None, set()),
            (None, {"y"}),
            ({"y"}, {"x", "y"}),
            ({"x"}, set()),
            ({"x"}, None),
            ({"y"}, None),
        ],
    )


@pytest.mark.parametrize("rounds", [99, 100, 101, 153, 199, 200, 503, 7200])
def test_same_bucket_counts_as_independently_sliced_rounds(rounds):
    check(
        grid(rounds), [({"x"} if i % 3 else set(), None if i % 7 else {"y"}) for i in range(rounds)]
    )


def test_entirely_halted():
    check(grid(4, halts=("x", "y")), [(None, None)] * 4)


def test_counts_must_agree_with_partition():
    r = CoverageRuns(grid(1))
    counts = {"left_only": 0, "right_only": 0, "neither": 0}
    with pytest.raises(ValueError, match="时刻"):
        r.finish(counts)
    r.observe(set(), None)
    with pytest.raises(ValueError, match="超出"):
        r.observe(set(), None)
    with pytest.raises(ValueError, match="计数"):
        r.finish(counts)


def test_missing_file_is_bounded_by_the_window():
    plan = grid(7200, roster=tuple(f"H{i}" for i in range(20_000)))
    r = CoverageRuns(plan)
    for _ in range(plan.checks):
        r.observe(None, None)
    result = r.finish(dict(left_only=0, right_only=0, neither=144_000_000))
    shared = result["neither"]
    assert shared["longest"]["checks"] == 7200 and shared["longest"]["ties"] == 20_000
    assert shared["whole_window"] == 20_000 and shared["longest"]["next_qualified"] is None


def test_same_marginals_distinct_duration(tmp_path):
    result = exercise(gaps=True)
    assert result["trading_days_credited"] == 0 and result["approved"] is False
    assert len(result["overlap"]["slices"]) == 10
    for row in result["overlap"]["slices"]:
        assert row["both_pct"] == row["either_pct"] == 99
        g = row["gaps"]
        left = g["left"]
        assert left == g["right"] == g["neither"] and left["points"] == 5
        if row["phase"] == "spread":
            assert left["episodes"] == left["affected_symbols"] == 5
            assert left["longest"]["checks"] == 1 and left["longest"]["span_seconds"] == 0
        else:
            assert left["episodes"] == left["affected_symbols"] == 1
            assert left["longest"]["checks"] == 5 and left["longest"]["span_seconds"] == 4
    destination = tmp_path / "view.html"
    write_view(result, destination)
    html = destination.read_text(encoding="utf-8")
    published = Path(__file__).resolve().parents[2] / "docs/evidence/p17/gaps.html"
    assert html == published.read_text(encoding="utf-8")
    assert "DEMO01" not in html and "fictional.v1" not in html and "connect-src 'none'" in html
    data = json.loads(html.split('type="application/json">')[1].split("</script>")[0])
    assert data["gaps"] == [s["gaps"] for s in result["overlap"]["slices"]]
    with pytest.raises(FileExistsError):
        write_view(result, destination)


def test_missing_stale_and_halts_compose_and_stay_local(tmp_path):
    c = Comparison.model_validate_json(FIXTURE.read_bytes())
    a, b = (next(c.plans(s)) for s in c.sources[:2])
    for plan in (a, b):
        digest = plan.fingerprint()
        rows = [Header(plan_sha256=digest).model_dump_json()]
        i = int(plan == b)
        t = plan.at(i)
        # Out-of-age reading is a point failure even though a row was received.
        records = [
            Reading(symbol="DEMO02", status="ok", source=t, received=t, available=t),
            Reading(
                symbol="DEMO01",
                status="ok",
                source=t - timedelta(seconds=6),
                received=t,
                available=t,
            ),
        ]
        rows.append(Check(index=i, at=t, readings=records).model_dump_json())
        (tmp_path / f"{digest}.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")
    base = compare(c, tmp_path, pair=PAIR)
    with_gaps = compare(c, tmp_path, pair=PAIR, gaps=True)
    reverse = compare(c, tmp_path, pair=PAIR[::-1], gaps=True)
    for index, row in enumerate(with_gaps["overlap"]["slices"]):
        g = row.pop("gaps")
        other = reverse["overlap"]["slices"][index]["gaps"]
        assert (
            g["neither"] == other["neither"]
            and g["left"] == other["right"]
            and g["right"] == other["left"]
        )
        if index == 0:
            assert g["eligible"] == 2
            assert g["neither"]["points"] == 2 and g["neither"]["whole_window"] == 1
            assert g["left"]["open_at_start"] == 1 and g["left"]["open_at_end"] == 2
        else:
            assert g["neither"]["whole_window"] == g["eligible"]
            assert g["neither"]["longest"]["checks"] == g["checks"]
    assert base == with_gaps
    assert "DEMO01" not in json.dumps(reverse["overlap"])


def test_gaps_require_a_pair_and_do_not_hide_extra_input(tmp_path, monkeypatch):
    c = Comparison.model_validate_json(FIXTURE.read_bytes())
    with pytest.raises(ValueError, match="来源"):
        compare(c, tmp_path, gaps=True)
    (tmp_path / "extra.jsonl").write_text("{}\n")
    with pytest.raises(ValueError, match="额外"):
        compare(c, tmp_path, pair=PAIR, gaps=True)
    monkeypatch.setattr(
        "sys.argv", ["test", str(FIXTURE), "--observations", str(tmp_path), "--gaps"]
    )
    with pytest.raises(SystemExit) as e:
        main()
    assert e.value.code == 2
